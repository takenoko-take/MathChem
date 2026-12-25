"""Build conservative reflowable TeX candidates. Does not overwrite live files."""
import sys,json,zipfile,re,collections
from pathlib import Path
from itertools import groupby
root=Path(__file__).resolve().parent
out=Path(sys.argv[1]);out.mkdir(exist_ok=True)
def check(ok,msg):
 if not ok:raise ValueError(msg)
greek=dict(zip('®¯°±µ¼Á!', 'alpha beta gamma delta theta pi phi omega'.split()))
greek.update({chr(96):'ell',"'":'varphi'})
symbols={'¡':'-','!':r'\to ','·':r'\leqq ','¸':r'\geqq ','Ý':r'\cdots ','f':r'\{','g':r'\}','¢':r'\cdot ','j':'|','0':r'\prime ','1':r'\infty ','4':r'\triangle ','Î':r'\angle ','°':r'\equiv ','Ë':r'\ne ','¤':r'\ast ','±':r'\circ ','²':r'\bullet ','£':r'\times ','\\':r'\cap ','[':r'\cup ','?':r'\perp ','§':r'\pm ','2':r'\in ','3':r'\ni ','¥':r'\div ','á':'=','½':r'\subset ','¾':r'\supset '}
def token(f,c):
 if f=='ceoi':
  if c in greek:return '\\'+greek[c]+' '
  if c in ';:':return {';':',',':':'.'}[c]
  if c in '<>' or (c.isascii() and c.isalpha()):return c
 if f=='ceoex' and c=='Z':return 'INTEGRAL'
 if f=='ceoex' and c=='P':return 'SUMOP'
 if f=='ceor':
  if c.isascii() and (c.isalnum() or c in '(),!+./=[]:-'):return c
  if c=='¡':return r'\Gamma '
 if f=='ceosy' and c in symbols:return symbols[c]
 if f=='muparen':
  if c in '#$%&' + "'(":return '('
  if c in ';<=>?@':return ')'
 if f=='ceorb' and c.isascii() and c.isalnum():return r'\mathbf{'+c+'}'
 raise ValueError('symbol '+f+' '+c)
def math(chars,bars):
 # PDF text runs are in reading order. Reject ambiguous vertical geometry.
 def line(a):
  check(a,'empty')
  big=[v[1] for v in a if v[2]>=8]
  y=big[0] if big else a[0][1]
  res='';i=0
  while i<len(a):
   x,b,s,t=a[i]
   if s<8 and big:
    check(res and 1.05<abs(b-y)<6.2,'script')
    j=i+1
    while j<len(a) and a[j][2]<8 and abs(a[j][1]-b)<.35:j+=1
    res+=('^' if b<y else '_')+'{'+line(a[i:j])+'}';i=j;continue
   check(abs(y-b)<.55,'offset')
   res+=t;i+=1
  return res
 # Arrows above capital pairs are separate font characters in the original.
 for i in range(len(chars)-4,-1,-1):
  if i+3>=len(chars):continue
  a,b,c,d=chars[i:i+4]
  if a[3]=='-' and b[3]==r'\to ' and abs(a[0]-c[0])<1 and 5<c[1]-a[1]<10 and re.fullmatch('[A-Z]{2}',c[3]+d[3]):
   chars[i:i+4]=[(c[0],c[1],c[2],r'\overrightarrow{'+c[3]+d[3]+'}')]
 for bar in sorted(bars,key=lambda a:a[2]-a[0]):
  x,y,r,_=bar
  idx=[i for i,(a,b,s,t) in enumerate(chars) if x-.2<a<r-.35 and abs(b-y)<14]
  if not idx:continue
  l,h=min(idx),max(idx)+1
  check(h-l==len(idx),'cross')
  part=chars[l:h]
  if l and chars[l-1][3]=='SQ' and abs(chars[l-1][0]-x)<14:
   check(all(b>y for a,b,s,t in part),'sqrt')
   base=next(v[1]for v in part if v[2]>8)
   chars[l-1:h]=[(chars[l-1][0],base,10,r'\sqrt{'+line(part)+'}')]
  else:
   top=[v for v in part if v[1]<y];bot=[v for v in part if v[1]>y]
   check(top and bot and top+bot==part and 7<bot[0][1]-top[0][1]<18,'frac')
   chars[l:h]=[(x,y+3.58,10,r'\dfrac{'+line(top)+'}{'+line(bot)+'}')]
  bars_used.add(tuple(bar))
 while any(v[3] in ('INTEGRAL','SUMOP') for v in chars):
  i=next(i for i,v in enumerate(chars) if v[3] in ('INTEGRAL','SUMOP'))
  a,b,sz,op=chars[i];j=i+1
  if op=='SUMOP':
   l=i
   while l and chars[l-1][2]<8 and abs(chars[l-1][1]-b+2)<2:l-=1
   while j<len(chars) and chars[j][2]<8 and abs(chars[j][1]-b-15)<2:j+=1
   check(l<i and j>i+1,'sum')
   chars[l:j]=[(a,b+7.7,10,r'\displaystyle\sum_{'+line(chars[i+1:j])+'}^{'+line(chars[l:i])+'}')]
  else:
   while j<len(chars) and chars[j][2]<8 and 0<chars[j][1]-b<22:j+=1
   items=chars[i+1:j];bounds=''
   if items:
    hi=[v for v in items if v[1]-b<10];lo=[v for v in items if v[1]-b>10]
    check(hi and lo,'integral')
    bounds='_{'+line(lo)+'}^{'+line(hi)+'}'
   chars[i:j]=[(a,b+13,10,r'\displaystyle\int'+bounds+' ')]
 z=line(chars)
 check('SQ' not in z and not re.search(r'[_^]\{[^{}]*\}([_^])\{[^{}]*\}\1',z),'nested')
 z=re.sub(r'(?<![\\a-zA-Z])(sin|cos|tan|log|lim|arg)',r'\\\1 ',z)
 check(not re.search(r'([_^])\{[^{}]*\}\1',z),'double')
 check(not re.search(r'[a-z]{4,}',re.sub(r'\\[a-zA-Z]+','',z)),'word')
 return z.rstrip()
def solve(p):
 check(not p['imgs'],'image')
 bars=[]
 boxes=[];verts=[]
 draws=[d for d in p['draws'][4:] if d['col']!=[.5,.5,.5]]
 i=0
 while i<len(draws):
  d=draws[i];i+=1
  if i+2<len(draws):
   a,b,c,e=[q['rect']for q in draws[i-1:i+3]]
   if (a[1]==a[3] and b[0]==b[2] and c[0]==c[2] and e[1]==e[3]
       and abs(a[0]-b[0])<1 and abs(a[2]-c[0])<1 and abs(a[1]-b[1])<1 and abs(e[1]-c[3])<1 and 8<e[1]-a[1]<24):
    boxes.append((a[0],a[1],a[2],e[1]));i+=3;continue
  if d['col']==[.5,.5,.5]:continue
  x,y,r,b=d['rect']
  if x==r and 8<b-y<40 and d['t']=='s' and len(d['items'])==1:
   # Pair vertical delimiters with the same span.
   verts.append((x,y,b));continue
  check(d['t']=='s' and y==b and len(d['items'])==1 and r-x<175,'figure')
  bars.append(d['rect'])
 elements=[]
 seen=set()
 for s in p['spans']:
  if s['col'] in ([1,1,1],[.5,.5,.5]):continue
  check(s['col']==[0,0,0],'color')
  f=s['f'];text=''.join(chr(v[0])for v in s['ch'])
  if text=='問題' and not elements:continue
  for u,g,x,y,*_ in s['ch']:
   c=chr(u)
   if f.startswith('Harano') and s['s']<6:continue
   box=next((bb for bb in boxes if bb[0]-1<=x<=bb[2] and bb[1]<y<bb[3]+1),None)
   if box:
    if f=='muparen':
     c=token(f,c)
    if box not in seen:elements.append(('box',r'\fbox{\strut '));seen.add(box)
    check(re.fullmatch('[ぁ-んァ-ヶア-ン0-9０-９A-Za-z（）()　]',c),'box')
    elements.append(('box',c));continue
   if f.startswith('Harano'):
    check(ord(c)>127 and c!='�','text')
    elements.append(('jp',c))
   else:elements.append(('math',(x,y,s['s'],'SQ' if f=='cesq' else token(f,c))))
 for (y,b),vs in groupby(sorted(verts,key=lambda v:(v[1],v[2],v[0])),key=lambda v:v[1:]):
  xs=[v[0]for v in vs]
  check(len(xs)%2==0,'vertical')
  for x,r in zip(xs[::2],xs[1::2]):
   idx=[i for i,(t,c)in enumerate(elements)if t=='math' and x<c[0]<r and y<c[1]<b]
   check(idx and idx[-1]-idx[0]+1==len(idx),'abs')
   l,h=idx[0],idx[-1]+1
   base=(b+y)/2+3.58
   elements.insert(h,('math',(r,base,10,r'\rvert ')))
   elements.insert(l,('math',(x,base,10,r'\lvert ')))
 check(len(seen)==len(boxes),'emptybox')
 parts=[]
 for typ,group in groupby(elements,key=lambda v:v[0]):
  data=[e[1]for e in group]
  if typ=='box':
   parts.append(''.join(data).replace(r'\fbox',r'}\fbox')[1:]+'}');continue
  if typ=='jp':parts.append(''.join(data));continue
  sub=[b for b in bars if any(b[0]-.2<v[0]<b[2]-.35 and abs(v[1]-b[1])<14 for v in data)]
  check(not any(tuple(b)in bars_used for b in sub),'cross')
  z=math(data,sub)
  if re.match(r'^\([1-9]\)',z) and data[0][0]<68 and data[0][1]>80:
   parts.append('\n\\par\\medskip\\noindent '+z[:3]+'\\quad ')
   if z[3:]:parts.append(r'\('+z[3:]+r'\)')
  elif z.startswith(r'\displaystyle\int') and parts and parts[-1].endswith('。'):
   parts.append('\n\\['+z+'\\]\n')
  else:parts.append(r'\('+z+r'\)')
 check(len(bars)==len(bars_used),'rule')
 t=''.join(parts).strip()
 check(not re.search('下図|右図|次の図|左図|下の図|次の表',t),'figure-ref')
 check(not re.search(r'\\(?:cos|sin|log|tan|lim) [a-zA-Z]{4}',t),'operator')
 check(t and '大学' not in t and '年度' not in t,'meta')
 return t
rejected={};done=[]
with zipfile.ZipFile(root/'trace.zip') as z:
 for filename in z.namelist():
  key=Path(filename).stem
  if not (root/(key+'.tex')).read_text().startswith(r'\par\noindent\begingroup\setlength'):continue
  bars_used=set()
  try:
   data=json.loads(z.read(filename));check(data['n']==1,'pages')
   t=solve(data['pages'][0])
   (out/(key+'.tex')).write_text(t+'\n');done.append(key)
  except (ValueError,StopIteration) as ex:rejected[key]=str(ex)
print(len(done),collections.Counter(rejected.values()).most_common(18))
(out/'skipped.json').write_text(json.dumps(rejected,ensure_ascii=False,indent=1))
