"""Recover text coordinates; retain diagram paths and nonstandard glyphs on a vector layer."""
import json,re,html,zipfile
from pathlib import Path
import pymupdf as fitz
here=Path(__file__).resolve().parent
root=here.parents[1]
archive=here/'transcriptions.zip'
if not archive.exists():
 with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
  for p in here.glob('*.tex'):z.write(p,p.name)
data={}
def fmt(x):return str(round(x,3))
def page(path):
 s=path.read_text()
 ox,oy,w,h=map(float,re.search(r'viewBox="([^"]+)"',s)[1].split())
 runs=[]
 def take(m):
  t=m[0]
  a=re.search(r'data-text="([^"]+)"',t)
  b=re.search(r'transform="matrix\(([^)]+)\)"',t)
  if not a or not b:return t
  c=html.unescape(a[1]);sx,u,v,sy,x,y=map(float,b[1].replace(',',' ').split())
  x-=ox;y-=oy
  if u or v or sx<3 or sy>=0 or not (0<=x<w and 0<=y<h):return t
  if not re.fullmatch('[一-鿿ぁ-んァ-ヶー々A-Za-z0-9]',c):return t
  if runs and abs(runs[-1][1]-y)<.05 and abs(runs[-1][2]-sx)<.05 and abs(runs[-1][0]+len(runs[-1][3])*sx-x)<.17 and ord(c)>255 and ord(runs[-1][3][0])>255:
   runs[-1][3]+=c
  else:runs.append([x,y,sx,c])
  return ''
 layer=re.sub(r'<use [^>]+/>',take,s)
 name='figures/'+path.stem+'.pdf'
 with fitz.open(stream=layer.encode(),filetype='svg') as src:
  pdf=src.convert_to_pdf()
 with fitz.open(stream=pdf,filetype='pdf') as d:
  if d[0].get_images(): raise ValueError(path)
  d.save(here/name,garbage=4,deflate=True)
 out=[r'\par\noindent\begingroup\setlength{\unitlength}{1bp}',r'\resizebox{'+fmt(min(448,641*w/h))+r'bp}{!}{\begin{picture}('+fmt(w)+','+fmt(h)+')',r'\put(0,0){\includegraphics[width='+fmt(w)+'bp,height='+fmt(h)+'bp]{tex/chem/'+name+'}}']
 for x,y,sz,text in runs:
  item=r'\fontsize{'+fmt(sz*(1.08 if ord(text[0])>255 else .97))+r'bp}{12bp}\selectfont '+text
  if len(text)>1:item=r'\resizebox{'+fmt(sz*len(text))+'bp}{!}{'+item+'}'
  out.append(r'\put('+fmt(x)+','+fmt(h-y)+'){'+item+'}')
 out.append(r'\end{picture}}\endgroup\par')
 return '\n'.join(out),sum(len(r[3])for r in runs)
for src in ['chem-univ','chem-center']:
 s=(root/'assets/js'/(src+'.js')).read_text()
 for e in json.loads(s[s.index('['):s.rindex(']')+1]):
  paths=[root/'assets'/src/p for p in e['pages']]
  if not any('data-text=' in p.read_text() for p in paths):continue
  pages,counts=zip(*(page(p)for p in paths))
  if sum(counts)<10:continue
  data[e['id']]=counts
  (here/(e['id']+'.tex')).write_text('\n\\clearpage\n'.join(pages)+'\n')
(here/'layout.json').write_text(json.dumps(data,indent=1))
print(len(data),sum(map(len,data.values())),sum(map(sum,data.values())))
