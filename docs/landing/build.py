import json,base64
s=open('concept.src.html').read()
dark=open('../../app/public/mark-dark.svg').read(); light=open('../../app/public/mark.svg').read()
uri=lambda f:'data:image/jpeg;base64,'+base64.b64encode(open(f,'rb').read()).decode()
s=s.replace('%%MARK_DARK%%',dark).replace('%%MARK_LIGHT%%',light).replace('%%LOGO%%',json.dumps(json.load(open('logo.json')),separators=(',',':'))).replace('%%SHOT_DARK%%',uri('hero-dark.jpg')).replace('%%SHOT_LIGHT%%',uri('hero-light.jpg'))
# artifact (fragment, buttons stay on the page) and the real page (full document, buttons go to /app)
open('concept.html','w').write(s.replace('%%APP_URL%%',''))
i=s.index('</style>')+len('</style>')
pre='<!doctype html>\n<html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#060A17"><link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta property="og:title" content="Wickless"><meta property="og:description" content="Get paid for where a token\'s price ends, with no liquidation.">\n<script>try{if(localStorage.getItem("wl-theme")==="light")document.documentElement.dataset.theme="light"}catch(e){}</script>\n'
strip=lambda x:x.replace('<meta name="claude:viewport-fit-sides" content="cover">\n','')
page=pre+strip(s[:i]).replace('%%APP_URL%%','/app')+'</head><body>'+s[i:].replace('%%APP_URL%%','/app')+'</body></html>'
open('../../app/public/landing.html','w').write(page); print(len(s),len(page))
