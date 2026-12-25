"""Generate LuaLaTeX picture fragments from PyMuPDF trace JSON and catalog paths."""
from pathlib import Path
import json,re,sys,collections,zipfile
root=Path(__file__).resolve().parent
site=root.parents[1]
stats={}
prior=json.loads((root/'status.json').read_text()) if (root/'status.json').exists() else {}
audit=json.loads((root/'audit.json').read_text()) if (root/'audit.json').exists() else {}
symbols={'®':'alpha','¯':'beta','°':'gamma','±':'delta','µ':'theta','¼':'pi','Á':'phi','!':'omega',"'":'varphi','`':'ell'}
def n(x):return str(round(x,3))
def pos(x,y):return '('+n(x)+','+n(y)+')'
def char(f,c):
 if f.startswith('Harano') and ord(c)>127 and c!='�':return c
 if f=='ceoi' and c in symbols:return '$\\'+symbols[c]+'$'
 if f=='ceoi' and (c.isascii() and (c.isalpha() or c in '<>')):return '$'+c+'$'
 if f=='ceor' and c.isascii() and (c.isalnum() or c in '()=+.,![]:/'):return c
 if f=='ceosy' and c=='¡':return '$-$'
 return None
def convert(path):
 data=json.loads(path.read_text());key=path.stem
 dest=root/(key+'.tex')
 if dest.exists() and not dest.read_text().startswith(r'\par\noindent\begingroup\setlength{\unitlength}'):
  stats[key]=audit.get(key,[]);return
 svg=(site/'assets/uee'/(key+'.svg')).read_text()
 glyph=iter(re.findall(r'<use xlink:href="#([^"]+)"',svg))
 defs=dict(re.findall(r'<path id="([^"]+)" d="([^"]+)"',svg))
 out=[];issues=[]
 for j,p in enumerate(data['pages']):
  chars=[];lines=[]
  for s in p['spans']:
   txt=''.join(chr(c[0]) for c in s['ch'])
   for c in s['ch']:
    g=next(glyph)
    if s['col'] in ([1,1,1],[.5,.5,.5]) or (txt=='問題' and c[2]<90 and c[3]<85):continue
    chars.append((c[2],c[3],s['s'],s['f'],chr(c[0]),g))
  if p['imgs']:issues.append('figure')
  for i,d in enumerate(p['draws']):
   if (not j and i<4 and d['t']=='f') or d['col']==[.5,.5,.5] or d['rect'][2]-d['rect'][0]>505:continue
   lines.append(d)
  if not chars:issues.append('empty');continue
  top=min([y-s for x,y,s,*_ in chars]+[d['rect'][1] for d in lines])-2
  bottom=max([y+.4*s for x,y,s,*_ in chars]+[d['rect'][3] for d in lines])+3
  if j:out.append(r'\clearpage')
  h=bottom-top
  out+=[r'\par\noindent\begingroup\setlength{\unitlength}{1bp}',r'\resizebox{'+n(min(446,640*485/h))+r'bp}{!}{\begin{picture}'+pos(485,h)]
  def put(x,y,t):out.append(r'\put'+pos(x-56,bottom-y)+'{'+t+'}')
  for d in lines:
   if d['w'] and len(d['items'])==1 and d['items'][0][0]=='l':
    _,a,b,c,e=d['items'][0]
    if b==e:
     put(min(a,c),b+d['w']/2,r'\rule{'+n(abs(c-a))+'bp}{'+n(d['w'])+'bp}');continue
   pieces=[]
   for it in d['items']:
    if not it:continue
    op,*v=it
    def xy(i):return pos(v[i]-56,bottom-v[i+1])
    if op=='l':pieces.append(xy(0)+'--'+xy(2))
    elif op=='c':pieces.append(xy(0)+' .. controls '+xy(2)+' and '+xy(4)+' .. '+xy(6))
    elif op=='re':pieces.append(xy(0)+' rectangle '+xy(2))
   if pieces:
    issues.append('drawing')
    out.append(r'\put(0,0){\tikz[overlay,x=1bp,y=1bp]\draw[line width='+n(d['w'] or .4)+'bp] '+' '.join(pieces)+';}')
  for x,y,s,f,c,g in chars:
   t=char(f,c)
   if t is not None:
    put(x,y,r'\fontsize{'+n(s*(1.08 if f.startswith('Harano') else 1))+'bp}{12bp}\\selectfont '+t)
   elif g in defs:
    shape=defs[g]
    if not re.fullmatch(r'[MLHVCSQTZAmlhvcsqtza0-9., +\-]+',shape):issues.append('shape');continue
    put(x,y,r'\tikz[overlay,scale='+n(s*1.00375)+r']\fill svg {'+shape+'};')
   elif not c.isspace():issues.append('missing')
  out.append(r'\end{picture}}\endgroup\par')
 (root/(key+'.tex')).write_text('\n'.join(out)+'\n')
 stats[key]=sorted(set(issues))
if len(sys.argv)>1:
 for p in sorted(Path(sys.argv[1]).glob('*.json')):convert(p)
else:
 with zipfile.ZipFile(root/'trace.zip') as z:
  for name in z.namelist():convert(zipfile.Path(z,name))
(root/'preamble.tex').write_text('\\usetikzlibrary{svg.path}\n')
(root/'status.json').write_text(json.dumps({**prior,**{k:prior.get(k,'review') for k in stats}},indent=1))
(root/'audit.json').write_text(json.dumps(stats,indent=1))
print(len(stats),collections.Counter(x for v in stats.values()for x in v))
