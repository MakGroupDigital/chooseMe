#!/usr/bin/env python3
"""Synthetic-only Firestore REST rules receipt. Run against designated loopback emulator."""
import urllib.request, urllib.error, urllib.parse, json, base64, time

PROJECT = 'demo-chooseme-moderation-integrity'
BASE = 'http://127.0.0.1:18739/v1/projects/' + PROJECT + '/databases/(default)/documents'
def field(v):
    if v is None: return {'nullValue': None}
    if isinstance(v, bool): return {'booleanValue': v}
    if isinstance(v, int): return {'integerValue': str(v)}
    if isinstance(v, str): return {'stringValue': v}
    if isinstance(v, list): return {'arrayValue': {'values': [field(x) for x in v]}}
    raise TypeError(type(v))
def token(uid):
    if uid == 'owner': return 'owner' # Emulator-only admin seed.
    def b(x): return base64.urlsafe_b64encode(json.dumps(x, separators=(',', ':')).encode()).decode().rstrip('=')
    return b({'alg':'none','typ':'JWT'}) + '.' + b({'sub':uid,'user_id':uid,'aud':PROJECT,
        'iss':'https://securetoken.google.com/'+PROJECT,'iat':int(time.time()),'exp':int(time.time())+3600,
        'firebase':{'sign_in_provider':'custom'}}) + '.'
def request(method, path, uid, data=None, mask=None):
    assert BASE.startswith('http://127.0.0.1:18739/') and PROJECT.startswith('demo-')
    url = BASE + '/' + path
    if mask: url += '?' + urllib.parse.urlencode([('updateMask.fieldPaths', name) for name in mask])
    body=json.dumps({'fields': {k:field(v) for k,v in data.items()}}).encode() if data is not None else None
    req=urllib.request.Request(url,data=body,method=method,headers={'Content-Type':'application/json','Authorization':'Bearer '+token(uid)})
    try:
        with urllib.request.urlopen(req,timeout=20) as res: return res.status, json.loads(res.read())
    except urllib.error.HTTPError as exc: return exc.code, {}
checks=[]
def expect(label,path,uid,data=None,mask=None,ok=True,method='PATCH'):
    status,res=request(method,path,uid,data,mask);good=status in (200,201,204) if ok else status==403
    print(('PASS' if good else 'FAIL'),label,status,flush=True); checks.append(good)
    return res
for uid, data in [('author',{'type':'presse'}),('reader',{'type':'athlete'}),('moderator',{'role':'admin'})]:
    expect('seed '+uid,'users/'+uid,'owner',data)
for collection in ['users/author/performances','user/author/performances','users/author/publication','user/author/publication','reportage']:
    p=collection+'/content'; press=collection=='reportage'; normal={'title':'fixture','likes':[]}
    if press: normal.update({'reporterId':'author','authorId':'author','status':'publié'})
    expect(collection+' create legitimate',p,'author',normal)
    expect(collection+' forge moderation',collection+'/forged','author',{**normal,'moderationStatus':'approved'},ok=False)
    expect(collection+' forge review ID',collection+'/forged-id','author',{**normal,'moderationReviewId':'fake'},ok=False)
    expect(collection+' legacy/normal title edit',p,'author',{'title':'edited'},['title'])
    expect(collection+' other reader likes',p,'reader',{'likes':['reader']},['likes'])
    expect(collection+' owner adds like',p,'author',{'likes':['reader','author']},['likes'])
    expect(collection+' admin hide',p,'moderator',{'status':'masqué','moderationStatus':'masqué','moderatedBy':'moderator'},['status','moderationStatus','moderatedBy'])
    expect(collection+' owner unhide status',p,'author',{'status':'publié'},['status'],ok=False)
    expect(collection+' owner unhide marker',p,'author',{'moderationStatus':'approved'},['moderationStatus'],ok=False)
    expect(collection+' owner erase marker',p,'author',{},['moderationStatus'],ok=False)
    expect(collection+' owner modify other flag',p,'author',{'hidden':False},['hidden'],ok=False)
    expect(collection+' owner title edit keeps hidden',p,'author',{'title':'still hidden'},['title'])
    r=expect(collection+' hidden marker retained',p,'reader',method='GET')
    assert r['fields']['moderationStatus']['stringValue']=='masqué'
    expect(collection+' admin restore approved',p,'moderator',{'status':'publié','moderationStatus':'approved'},['status','moderationStatus'])
    # Client-only exact nested routes protect marker writes; legacy absent status remains valid.
    comment=p+'/comments/c'
    expect(collection+' ordinary comment',comment,'reader',{'userId':'reader','text':'fixture comment'})
    expect(collection+' forged comment marker',p+'/comments/forged','reader',{'userId':'reader','text':'fixture','moderationStatus':'approved'},ok=False)
    expect(collection+' admin comment hide',comment,'moderator',{'status':'masqué','moderationStatus':'masqué'},['status','moderationStatus'])
    expect(collection+' comment author cannot unhide',comment,'reader',{'status':'publié'},['status'],ok=False)
    expect(collection+' comment owner edit text',comment,'reader',{'text':'edited text'},['text'])
    reply=comment+'/replies/r'
    expect(collection+' ordinary reply',reply,'author',{'userId':'author','text':'fixture reply'})
    expect(collection+' admin reply hide',reply,'moderator',{'moderationStatus':'masqué'},['moderationStatus'])
    expect(collection+' reply author cannot unhide',reply,'author',{'moderationStatus':'approved'},['moderationStatus'],ok=False)
print(f'{sum(checks)}/{len(checks)} checks passed')
assert all(checks), 'Firestore moderation rules regression'
