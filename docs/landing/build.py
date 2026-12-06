import json
s=open('concept.src.html').read()
dark=open('../../app/public/mark-dark.svg').read(); light=open('../../app/public/mark.svg').read()
s=s.replace('%%MARK_DARK%%',dark).replace('%%MARK_LIGHT%%',light).replace('%%LOGO%%',json.dumps(json.load(open('logo.json')),separators=(',',':')))
open('concept.html','w').write(s); print(len(s))
