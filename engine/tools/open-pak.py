"""Makes the closed parts of fnq's scripts open in the packed resources of a trial app, as the tests do with a copy of the extension."""
import gzip,struct,sys,shutil,subprocess
from pathlib import Path
app=Path(sys.argv[1]); ext=Path(sys.argv[2]); pak=app/"Contents/Frameworks/FnQ Framework.framework/Versions/Current/Resources/resources.pak"
b=pak.read_bytes(); v,enc,n,a=struct.unpack_from("<IIHH",b); assert v==5,(v)
ent=[struct.unpack_from("<HI",b,12+6*i) for i in range(n+1)]; al=b[12+6*(n+1):12+6*(n+1)+4*a]
data=[b[ent[i][1]:ent[i+1][1]] for i in range(n)]
CH={"helper-page.js":('mode: "closed"','mode: "open"'),"mini.js":('mode: "closed"','mode: "open"'),"upload-page.js":('mode: "closed"','mode: "open"'),"lib/stats/screen.js":("chrome.idle.queryState(QUIET)",'globalThis.usedNow ?? "locked"')}
def plain(d):
    if d[:2]==b"\x1f\x8b": return "gz",gzip.decompress(d)
    if d[:2]==b"\x1e\x9b": return "br",None
    return "",d
done=set(); br=0
want={f:(ext/f).read_bytes() for f in CH}
for i,d in enumerate(data):
    k,p=plain(d); br+=k=="br"
    for f,w in want.items():
        if p==w:
            q=p.decode().replace(*CH[f]).encode(); assert q!=p
            data[i]=gzip.compress(q) if k=="gz" else q; done.add((f,k))
print(n,"resources; brotli",br,"; changed",done); assert len(done)==len(CH)
off=12+6*(n+1)+4*a; head=struct.pack("<IIHH",v,enc,n,a); t=b""; o=off
for (i,_),d in zip(ent,data): t+=struct.pack("<HI",i,o); o+=len(d)
t+=struct.pack("<HI",ent[n][0],o); pak.write_bytes(head+t+al+b"".join(data))
# The browser takes some scripts from here.
disk=pak.parent/"fnq"
for f in CH: (disk/f).write_bytes(want[f].decode().replace(*CH[f]).encode())
for t in ("Contents/Frameworks/FnQ Framework.framework",""): subprocess.run(["codesign","--force","--sign","-",str(app/t)],check=True,capture_output=True)
