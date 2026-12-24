# Copyright 2026 The fnq Authors
# You can use, redistribute, and/or modify this source code under
# the terms of the GPL-3.0 license that can be found in the LICENSE file.
"""Lists the files of fnq for generate_grd.py. Usage: <folder> <list to write> <depfile to write>"""

import json
import sys
from pathlib import Path

folder, out_file, depfile = map(Path, sys.argv[1:])
files = sorted(p.relative_to(folder).as_posix() for p in folder.rglob('*') if p.is_file())

names = {}
for name in files:
  key = name.upper().translate(str.maketrans('/.-', '___'))
  if key in names:
    sys.exit(f'{name} and {names[key]} would get the same resource name')
  names[key] = name

out_file.write_text(json.dumps({'base_dir': folder.resolve().as_posix(), 'files': files}))
depfile.write_text(f'{out_file.as_posix()}: ' + ' '.join((folder / f).as_posix() for f in files) + '\n')
