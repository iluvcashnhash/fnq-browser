"""compare-checksums.py <verification-metadata.xml> <Gradle's files-2.1>: asks the sources what checksums they publish for the
libraries that Gradle has got, and compares. For the moment when a library changes; a build needs only the metadata itself."""
import concurrent.futures, hashlib, pathlib, sys, urllib.error, urllib.request, xml.etree.ElementTree as xml

SOURCES = ["https://repo.maven.apache.org/maven2", "https://dl.google.com/android/maven2", "https://maven.mozilla.org/maven2", "https://plugins.gradle.org/m2"]
ns = {"v": "https://schema.gradle.org/dependency-verification"}
cache = pathlib.Path(sys.argv[2])


def published(path):
    for source in SOURCES:
        try:
            with urllib.request.urlopen(f"{source}/{path}.sha1", timeout=30) as answer:
                return source, answer.read(200).decode().split()[0]
        except urllib.error.HTTPError:
            pass
    return None, None


def check(entry):
    group, name, version, file, sha256 = entry
    kept = [f for f in cache.glob(f"{group}/{name}/{version}/*/{file}")]
    if not kept: return "not in the cache", entry
    body = kept[0].read_bytes()
    if hashlib.sha256(body).hexdigest() != sha256: return "DIFFERENT from the metadata", entry
    folder = f"{group.replace('.', '/')}/{name}/{version}"
    source, sha1 = published(f"{folder}/{file}")
    # Libraries for several systems name their file otherwise inside than at the source.
    if source is None: source, sha1 = published(f"{folder}/{name}-{version}{pathlib.Path(file).suffix}")
    if source is None: return "nothing published", entry
    return (f"same as {source}" if hashlib.sha1(body).hexdigest() == sha1 else "DIFFERENT from the source"), entry


entries = [(c.get("group"), c.get("name"), c.get("version"), a.get("name"), a.find("v:sha256", ns).get("value"))
           for c in xml.parse(sys.argv[1]).iterfind(".//v:component", ns) for a in c.iterfind("v:artifact", ns)]
with concurrent.futures.ThreadPoolExecutor(32) as pool: results = list(pool.map(check, entries))
for what in sorted({r for r, _ in results}):
    those = [e for r, e in results if r == what]
    print(f"{len(those):5} {what}")
    if not what.startswith("same"): print("".join(f"        {' '.join(e)}\n" for e in those[:40]), end="")
sys.exit(any("DIFFERENT" in r for r, _ in results))
