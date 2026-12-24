// File handles are stored by the browser. The selected directory is synced by OneDrive.
window.setupDrive = function (core, getQuestions, replaceQuestions, editing, listsHooks) {
  'use strict';
  const status = document.getElementById('driveStatus');
  const connect = document.getElementById('driveConnect');
  const pick = document.getElementById('drivePick');
  const filename = 'questions.json';
  const listsFilename = 'lists.json';
  const listsSyncKey = 'exam-library.lists.sync.v1';
  const options = {mode:'readwrite'};
  const key = location.pathname.normalize('NFC');
  let dir, base, db, pending = 0, dirty = false, queue = Promise.resolve();
  function report(message, action, warning = false) {
    status.textContent = message;
    status.parentElement.dataset.error = String(warning);
    connect.hidden = !action;
    connect.textContent = action || '';
    pick.hidden = !dir;
  }
  if (!window.showDirectoryPicker || !window.indexedDB) {
    report('OneDrive自動保存は未設定です。パソコン版Chromeで開いてください。', null, true);
    return;
  }
  function openDB() {
    return new Promise((resolve,reject)=>{
      const req = indexedDB.open('exam-drive-v1',1);
      req.onupgradeneeded = ()=>req.result.createObjectStore('folders');
      req.onsuccess = ()=>resolve(req.result);
      req.onerror = ()=>reject(req.error);
    });
  }
  function settings(save) {
    return new Promise((resolve,reject)=>{
      const tx = db.transaction('folders',save?'readwrite':'readonly');
      const store = tx.objectStore('folders');
      const req = save ? store.put({dir,base},key) : store.get(key);
      tx.oncomplete = ()=>resolve(req.result);
      tx.onabort = ()=>reject(tx.error);
    });
  }
  function signature(questions) {
    const data = core.normalizeBackup({schemaVersion:core.SCHEMA_VERSION,questions});
    if (!data.ok) throw Error('invalid');
    return JSON.stringify(data.questions);
  }
  async function read() {
    let handle;
    try { handle = await dir.getFileHandle(filename); }
    catch(e) { if(e.name==='NotFoundError') return null; throw e; }
    const text = await (await handle.getFile()).text();
    const parsed = JSON.parse(text);
    if (parsed.app !== '入試問題ライブラリ' || !Array.isArray(parsed.questions)) throw Error('invalid');
    const data = core.normalizeBackup(parsed);
    if (!data.ok) throw Error('invalid');
    const normalized = JSON.stringify(data.questions);
    return {
      signature: normalized,
      questions: data.questions,
      changed: normalized !== JSON.stringify(parsed.questions)
    };
  }
  async function readSignature() {
    const result = await read();
    return result ? result.signature : null;
  }
  async function write(name, questions) {
    const file = await dir.getFileHandle(name,{create:true});
    const writer = await file.createWritable();
    try {
      await writer.write(JSON.stringify(core.createBackup(questions),null,2)+'\n');
      await writer.close();
    } catch(e) { await writer.abort().catch(()=>{}); throw e; }
  }
  async function sync(manual) {
    if (!dir) {
      report('初回はOneDrive内の「入試問題ライブラリ」を選択してください。','OneDriveを設定');
      return;
    }
    if (await dir.queryPermission(options)!=='granted') {
      report('自動保存を再開するにはフォルダへのアクセスを許可してください。','再許可',true);
      return;
    }
    const remoteFile = await read();
    const remote = remoteFile ? remoteFile.signature : null;
    const local = signature(getQuestions());
    const stored = core.readStoredState();
    const noLocalData = !dirty && stored.ok && stored.state === null;
    if (!stored.ok && !dirty && remote === null) {
      report('ブラウザの控えが読めません。保存先への書き出しを停止しました。','再確認',true);
      return;
    }
    if (remote === null && base && !manual) {
      report('questions.json が見つかりません。同期状況を確認してください。','再確認',true);
      return;
    }
    if (remote === null && base && !confirm('保存ファイルが見つかりません。現在の内容から再作成しますか？')) {
      report('自動保存を停止しました。','再確認',true); return;
    }
    if (remote !== null && (remote !== base || noLocalData || (!dirty && !stored.ok)) && remote !== local) {
      if (editing()) { report('編集を終えてから保存先を再確認してください。','再確認',true); return; }
      if (local !== base && !noLocalData) {
        if (!manual || !confirm('両方に異なるデータがあります。現在の内容を同じフォルダに別名で退避して、questions.json を読み込みますか？ キャンセルすると自動保存を停止します。')) {
          report('保存先とブラウザの内容が異なります。上書きを停止しました。','内容を確認',true); return;
        }
        await write('browser-backup-'+Date.now()+'.json',JSON.parse(local));
        if (signature(getQuestions())!==local || editing()) throw Error('changed');
      }
      replaceQuestions(JSON.parse(remote));
      base = remote;
      if (remoteFile.changed) {
        report('questions.json を整理中…');
        if (await readSignature() !== remote) throw Error('changed');
        await write(filename,JSON.parse(remote));
        if (await readSignature() !== remote) throw Error('changed');
      }
    } else if (remote !== local) {
      report('questions.json に保存中…');
      if (await readSignature() !== remote) throw Error('changed');
      await write(filename,JSON.parse(local));
      if (await readSignature() !== local) throw Error('changed');
      base = local;
    } else {
      base = local;
      if (remoteFile && remoteFile.changed) {
        report('questions.json を整理中…');
        if (await readSignature() !== remote) throw Error('changed');
        await write(filename,JSON.parse(remote));
        if (await readSignature() !== remote) throw Error('changed');
      }
    }
    await settings(true);
    dirty = signature(getQuestions())!==base;
    if (!dirty) report('保存済み · '+dir.name+'/questions.json（端末上）');
  }
  /* ----- リスト（lists.json）の同期 ----------------------------------------
     衝突ルール: 前回同期時の署名を localStorage に記録し、
     - リモートのみ変わっていればリモートを採用
     - ローカルのみ変わっていればローカルを書き出し
     - 両方変わっていればローカルを優先（書き出し）
     - リモートが無ければローカルがあれば書き出し */
  function validRemoteLists(lists) {
    if (!Array.isArray(lists)) return false;
    return lists.every(l => l && typeof l === 'object'
      && typeof l.id === 'string' && l.id
      && typeof l.name === 'string' && l.name
      && Array.isArray(l.items)
      && l.items.every(i => typeof i === 'string'));
  }
  function listsSignature(lists) {
    return JSON.stringify(lists.map(l => ({id:l.id, name:l.name, items:l.items})));
  }
  function readLastSynced() {
    try { return localStorage.getItem(listsSyncKey); } catch(e) { return null; }
  }
  function saveLastSynced(signature) {
    try {
      if (signature === null) localStorage.removeItem(listsSyncKey);
      else localStorage.setItem(listsSyncKey, signature);
    } catch(e) { /* 記録できなくても同期は継続 */ }
  }
  async function readRemoteLists() {
    let handle;
    try { handle = await dir.getFileHandle(listsFilename); }
    catch(e) { if(e.name==='NotFoundError') return null; throw e; }
    const parsed = JSON.parse(await (await handle.getFile()).text());
    if (!parsed || parsed.app !== '入試問題ライブラリ' || !validRemoteLists(parsed.lists)) throw Error('invalid-lists');
    return parsed.lists;
  }
  async function writeListsFile(lists) {
    const file = await dir.getFileHandle(listsFilename,{create:true});
    const writer = await file.createWritable();
    try {
      await writer.write(JSON.stringify({
        app:'入試問題ライブラリ',
        kind:'lists',
        version:1,
        updatedAt:new Date().toISOString(),
        lists
      },null,2)+'\n');
      await writer.close();
    } catch(e) { await writer.abort().catch(()=>{}); throw e; }
  }
  async function syncLists() {
    if (!dir || !listsHooks || typeof listsHooks.getLists !== 'function') return;
    if (await dir.queryPermission(options)!=='granted') return;
    try {
      const local = listsHooks.getLists();
      const localSig = listsSignature(local);
      const remote = await readRemoteLists();
      const lastSynced = readLastSynced();
      if (remote === null) {
        if (local.length) {
          await writeListsFile(local);
          saveLastSynced(localSig);
        }
        return;
      }
      const remoteSig = listsSignature(remote);
      const remoteChanged = remoteSig !== lastSynced;
      const localChanged = localSig !== lastSynced;
      if (lastSynced === null && !local.length) {
        // この端末では未同期でローカルが空 → リモートを採用
        if (typeof listsHooks.replaceLists === 'function') listsHooks.replaceLists(remote);
        saveLastSynced(remoteSig);
      } else if (remoteChanged && !localChanged) {
        if (typeof listsHooks.replaceLists === 'function') listsHooks.replaceLists(remote);
        saveLastSynced(remoteSig);
      } else if (localChanged) {
        // ローカルのみ、または両方変更 → ローカルを優先
        await writeListsFile(local);
        saveLastSynced(localSig);
      }
    } catch(e) {
      if (e.message === 'invalid-lists')
        report('lists.json の形式を確認できません。上書きを停止しました。','再確認',true);
      else
        report('リスト（lists.json）を同期できませんでした。権限・同期状況を確認してください。','再試行',true);
    }
  }
  function enqueue(job) {
    pending++;
    connect.disabled = pick.disabled = true;
    queue = queue.then(job).catch(e=>{
      if (e.name==='AbortError') return;
      console.error('問題ファイルの保存エラー',e.name);
      if (e.name==='SyntaxError' || e.message==='invalid')
        report('ファイルの形式を確認できません。上書きを停止しました。','再確認',true);
      else report('自動保存できません。権限・保存先・同期状況を確認してください。','再試行',true);
    }).finally(()=>{
      if (!--pending) connect.disabled = pick.disabled = false;
    });
  }
  async function run(manual) {
    await sync(manual);
    await syncLists();
  }
  function runLocked(manual) {
    return navigator.locks ? navigator.locks.request('exam-drive-save',()=>run(manual)) : run(manual);
  }
  function choose() {
    const picker = (window.__examDriveTest && typeof window.__examDriveTest.pick === 'function')
      ? window.__examDriveTest.pick : window.showDirectoryPicker.bind(window);
    const selection = picker({id:'exam-library',mode:'readwrite'});
    enqueue(async()=>{
      const next = await selection;
      if (next.name.normalize('NFC')!=='入試問題ライブラリ') {
        report('OneDrive内の「入試問題ライブラリ」フォルダを選んでください。','再選択',true);
        return;
      }
      if (!db) db = await openDB();
      if (!dir || !(await next.isSameEntry(dir))) base = null;
      dir = next;
      await settings(true);
      await runLocked(true);
    });
  }
  pick.onclick = choose;
  connect.onclick = ()=>{
    if (!dir || connect.textContent==='再選択') return choose();
    const permission = dir.requestPermission(options);
    enqueue(async()=>{await permission; await runLocked(true);});
  };
  enqueue(async()=>{
    db = await openDB();
    const saved = await settings(false);
    if (saved) { dir = saved.dir; base = saved.base; }
    await runLocked(false);
  });
  window.addEventListener('beforeunload',e=>{
    if (dir && dirty && pending) { e.preventDefault(); e.returnValue=''; }
  });
  return {changed(){
    dirty = true;
    if (dir) report('保存待ち…');
    enqueue(()=>runLocked(false));
  }, changedLists(){
    if (dir) report('保存待ち…');
    enqueue(()=>runLocked(false));
  }};
};
