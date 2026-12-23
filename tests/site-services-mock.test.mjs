import test from 'node:test';
import assert from 'node:assert/strict';
import {createMockServer,ERRORS,MOCK_APP_ID} from '../scripts/rssd-site-services-mock.mjs';

async function start(t,options={}){
 const server=createMockServer({delay:0,...options});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base='http://127.0.0.1:'+server.address().port;
 const open=async()=>{
  const response=await fetch(base+'/api/ai/session'),session=await response.json(),cookie=response.headers.get('set-cookie').split(';')[0];
  const headers={'content-type':'application/json',cookie,'x-rssd-csrf':session.csrf};
  return {session,cookie,headers,ask:(content,extra={})=>fetch(base+'/api/ai/chat',{method:'POST',headers,body:JSON.stringify({messages:[{role:'user',content}],stream:true,...extra})})};
 };
 return {base,open,server};
}
const failure=async(response,code)=>{assert.equal(response.status,ERRORS[code][0],code);assert.deepEqual(await response.json(),{error:{code,message:ERRORS[code][1]}});};

test('the mock opens a session and streams an OpenAI-style answer with a usage block',async t=>{
 const {base,open}=await start(t,{models:['fast','deep']}),b=await open();
 assert.deepEqual({...b.session,csrf:undefined,day:undefined},{csrf:undefined,day:undefined,signedIn:false,limit:3,remaining:3,ownKey:false});
 const answer=await b.ask('今日宜忌',{model:'someone-elses'});
 assert.equal(answer.status,200);assert.equal(answer.headers.get('content-type'),'text/event-stream');assert.equal(answer.headers.get('cache-control'),'no-store, no-transform');
 const events=(await answer.text()).split('\n\n').filter(Boolean).map(line=>line.replace(/^data: /,''));
 assert.equal(events.at(-1),'[DONE]');
 const chunks=events.slice(0,-1).map(event=>JSON.parse(event)),said=chunks.map(chunk=>chunk.choices[0]?.delta?.content||'').join('');
 assert.match(said,/今日宜忌/);assert.equal(chunks[0].model,'someone-elses','the answer names the caller\'s model, not the site\'s');assert(chunks.length>4);
 assert.equal(chunks.at(-1).usage.completion_tokens,said.length);assert.equal(chunks.at(-2).choices[0].finish_reason,'stop');
 // The same visitor keeps its cookie and sees what is left.
 const again=await fetch(base+'/api/ai/session',{headers:{cookie:b.cookie}});assert.equal(again.headers.get('set-cookie'),null);assert.equal((await again.json()).remaining,2);
 const whole=await (await b.ask('不要流式',{stream:false,model:'deep'})).json();
 assert.equal(whole.model,'deep');assert.match(whole.choices[0].message.content,/不要流式/);assert.equal(whole.object,'chat.completion');
});

test('the mock refuses what the Center would refuse, with the same codes',async t=>{
 const {base,open}=await start(t,{daily:2}),b=await open();
 await failure(await fetch(base+'/api/ai/chat',{method:'POST',headers:{'content-type':'application/json'},body:'{"messages":[{"role":"user","content":"问"}]}'}),'ai_session_required');
 await failure(await fetch(base+'/api/ai/chat',{method:'POST',headers:{...b.headers,'x-rssd-csrf':'0'.repeat(64)},body:'{"messages":[{"role":"user","content":"问"}]}'}),'ai_session_required');
 for(const body of ['not json','{}','{"messages":[]}','{"messages":[{"role":"user","content":"问"}],"stream":"yes"}'])await failure(await fetch(base+'/api/ai/chat',{method:'POST',headers:b.headers,body}),'ai_invalid_request');
 await failure(await b.ask('问',{api_key:'sk-own',base_url:'https://models.example/v1'}),'ai_own_key_disabled');
 // None of those used up the allowance.
 await (await b.ask('一')).text();await (await b.ask('二')).text();
 await failure(await b.ask('三'),'ai_daily_limit');
 // A developer can ask for any refusal by name.
 for(const code of ['ai_site_budget','ai_busy','ai_upstream_error','ai_rate_limited'])await failure(await b.ask('/fail '+code),code);
 await failure(await b.ask('/fail no_such_code'),'ai_invalid_request');
 const other=await fetch(base+'/elsewhere');assert.equal(other.status,404);
});

test('limits by the minute, closed anonymous use, own keys and another origin',async t=>{
 let now=Date.parse('2026-12-14T04:00:00Z');
 const fast=await start(t,{perMinute:2,daily:50,now:()=>now}),b=await fast.open();
 await (await b.ask('一')).text();await (await b.ask('二')).text();await failure(await b.ask('三'),'ai_rate_limited');
 now+=61000;assert.equal((await b.ask('四')).status,200);

 const closed=await start(t,{daily:0,ownKey:true}),c=await closed.open();
 assert.equal(c.session.limit,0);assert.equal(c.session.ownKey,true);await failure(await c.ask('问'),'ai_sign_in_required');
 const own=await (await c.ask('问',{api_key:'sk-own',base_url:'https://models.example/v1',model:'theirs',stream:false})).json();assert.equal(own.model,'theirs');

 const origin='http://localhost:5173',cross=await start(t,{origin}),d=await cross.open();
 const preflight=await fetch(cross.base+'/api/ai/chat',{method:'OPTIONS',headers:{origin}});
 assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),origin);assert.equal(preflight.headers.get('access-control-allow-credentials'),'true');assert.match(preflight.headers.get('access-control-allow-headers'),/X-RSSD-CSRF/);
 const allowed=await fetch(cross.base+'/api/ai/chat',{method:'POST',headers:{...d.headers,origin},body:'{"messages":[{"role":"user","content":"问"}],"stream":false}'});
 assert.equal(allowed.status,200);assert.equal(allowed.headers.get('access-control-allow-origin'),origin);
 await failure(await fetch(cross.base+'/api/ai/chat',{method:'POST',headers:{...d.headers,origin:'http://localhost:9999'},body:'{"messages":[{"role":"user","content":"问"}]}'}),'ai_session_required');
});

test('the mock registers, signs in and out, and counts a signed-in visitor against the signed-in allowance',async t=>{
 const {base,open}=await start(t,{daily:1,dailySignedIn:2}),b=await open();
 const cookies=[b.cookie],headers=()=>({'content-type':'application/json',cookie:cookies.join('; '),'x-rssd-csrf':b.session.csrf});
 const call=async(route,body)=>{
  const response=await fetch(base+'/api/account/'+route,{method:body===undefined?'GET':'POST',headers:headers(),...(body===undefined?{}:{body:JSON.stringify(body)})});
  const set=response.headers.get('set-cookie');
  if(set?.startsWith('rssd-account-mock=')){cookies.splice(1);if(!set.includes('Max-Age=0'))cookies.push(set.split(';')[0]);}
  return response;
 };
 const ask=()=>fetch(base+'/api/ai/chat',{method:'POST',headers:headers(),body:JSON.stringify({messages:[{role:'user',content:'问'}]})});
 // The account routes share the visitor cookie and its token with the AI routes.
 assert.deepEqual(await (await call('session')).json(),{csrf:b.session.csrf,signedIn:false,account:null,registration:true,emailCodes:false,providers:[],notice:true});
 assert.equal((await ask()).status,200);await failure(await ask(),'ai_daily_limit');
 await failure(await call('register',{email:'reader',password:'long enough'}),'account_invalid_email');
 await failure(await call('register',{email:'reader@mail.example',password:'short'}),'account_invalid_password');
 await failure(await call('register',{email:'reader@mail.example',password:'long enough',role:'admin'}),'account_invalid_request');
 const made=await call('register',{email:' Reader@Mail.Example ',password:'long enough'});
 assert.equal(made.status,201);assert.deepEqual(await made.json(),{signedIn:true,account:{email:'reader@mail.example'}});
 for(const attr of ['HttpOnly','SameSite=Lax','Path=/'])assert(made.headers.get('set-cookie').includes(attr));
 assert.deepEqual((await (await call('session')).json()).account,{email:'reader@mail.example',identities:[],membership:null,improve:true});
 const signedIn=await (await fetch(base+'/api/ai/session',{headers:headers()})).json();
 assert.equal(signedIn.signedIn,true);assert.equal(signedIn.limit,2);assert.equal(signedIn.remaining,2);
 assert.equal((await ask()).status,200);assert.equal((await ask()).status,200);await failure(await ask(),'ai_daily_limit');
 await failure(await call('register',{email:'reader@mail.example',password:'long enough'}),'account_email_taken');
 assert.deepEqual(await (await call('sign-out',{})).json(),{signedIn:false,account:null});
 assert.equal((await (await call('session')).json()).signedIn,false);
 await failure(await call('sign-in',{email:'reader@mail.example',password:'wrong password'}),'account_sign_in_failed');
 await failure(await call('sign-in',{email:'nobody@mail.example',password:'long enough'}),'account_sign_in_failed');
 assert.equal((await call('sign-in',{email:'reader@mail.example',password:'long enough'})).status,201);
 // The version of the notice a page may send along; one of another form is refused, as at the Center.
 assert.equal((await call('sign-in',{email:'reader@mail.example',password:'long enough',notice:'2026-12-23'})).status,201);
 for(const notice of ['','第二版',2,null,'1'.repeat(65)])await failure(await call('sign-in',{email:'reader@mail.example',password:'long enough',notice}),'account_invalid_request');
 // A request that is not from the page is refused.
 await failure(await fetch(base+'/api/account/sign-out',{method:'POST',headers:{...headers(),'x-rssd-csrf':'0'}}),'account_session_required');
});

test('the mock changes and resets a password, ending the sessions that were open',async t=>{
 const {base,open}=await start(t),b=await open(),other=await open();
 const post=(who,route,body,extra='')=>fetch(base+'/api/account/'+route,{method:'POST',headers:{...who.headers,cookie:who.cookie+extra},body:JSON.stringify(body)});
 const session=async(who,extra)=>(await (await fetch(base+'/api/account/session',{headers:{cookie:who.cookie+extra}})).json()).signedIn;
 const kept=response=>'; '+response.headers.get('set-cookie').split(';')[0];
 const first=kept(await post(b,'register',{email:'reader@mail.example',password:'long enough'}));
 const second=kept(await post(other,'sign-in',{email:'reader@mail.example',password:'long enough'}));
 await failure(await post(other,'password',{current:'long enough',password:'another one'}),'account_sign_in_required');
 await failure(await post(b,'password',{current:'not this',password:'another one'},first),'account_wrong_password');
 const changed=await post(b,'password',{current:'long enough',password:'another one'},first);assert.equal(changed.status,201);
 assert.equal(await session(b,kept(changed)),true);assert.equal(await session(b,first),false);assert.equal(await session(other,second),false);
 // The mock's own stand-in for the owner's button.
 assert.equal((await fetch(base+'/mock/reset-code',{method:'POST',body:JSON.stringify({email:'nobody@mail.example'})})).status,404);
 const {code}=await (await fetch(base+'/mock/reset-code',{method:'POST',body:JSON.stringify({email:'reader@mail.example'})})).json();assert.match(code,/^rssd_reset_/);
 await failure(await post(other,'password/reset',{code:'rssd_reset_wrong',password:'a third one'}),'account_reset_code_invalid');
 const reset=await post(other,'password/reset',{code,password:'a third one'});assert.deepEqual(await reset.json(),{signedIn:false,account:null});
 assert.equal(await session(b,kept(changed)),false);
 await failure(await post(other,'password/reset',{code,password:'a fourth one'}),'account_reset_code_invalid');
 await failure(await post(other,'sign-in',{email:'reader@mail.example',password:'another one'}),'account_sign_in_failed');
 assert.equal((await post(other,'sign-in',{email:'reader@mail.example',password:'a third one'})).status,201);
 const closed=await start(t,{registration:false}),visitor=await closed.open();
 await failure(await fetch(closed.base+'/api/account/register',{method:'POST',headers:visitor.headers,body:JSON.stringify({email:'reader@mail.example',password:'long enough'})}),'account_registration_closed');
});

test('the mock signs a client in with PKCE and serves it by its token',async t=>{
 const {createHash}=await import('node:crypto');
 const clients=[{id:'ime',name:'输入法',redirectUris:['xsime://sign-in']}];
 const {base,open}=await start(t,{daily:1,dailySignedIn:2,clients}),b=await open();
 const cookies=[b.cookie],page=()=>({'content-type':'application/json',cookie:cookies.join('; '),'x-rssd-csrf':b.session.csrf});
 const post=(route,body,headers=page())=>fetch(base+'/api/account/'+route,{method:'POST',headers,body:JSON.stringify(body)});
 const made=await post('register',{email:'reader@mail.example',password:'long enough'});cookies.push(made.headers.get('set-cookie').split(';')[0]);
 const verifier='v'.repeat(43),want={clientId:'ime',redirectUri:'xsime://sign-in',codeChallenge:createHash('sha256').update(verifier).digest('base64url'),codeChallengeMethod:'S256',state:'state-0123456789'};
 assert.deepEqual(await (await post('authorize/check',want)).json(),{client:{id:'ime',name:'输入法'},signedIn:true,account:{email:'reader@mail.example'}});
 await failure(await post('authorize',{...want,redirectUri:'xsime://elsewhere'}),'account_client_unknown');
 await failure(await post('authorize',{...want,codeChallengeMethod:'plain'}),'account_invalid_request');
 await failure(await post('authorize',want,{...page(),cookie:b.cookie}),'account_sign_in_required');
 await failure(await post('authorize',want,{'content-type':'application/json'}),'account_session_required');
 const code=async()=>{const callback=new URL((await (await post('authorize',want)).json()).callback);assert.equal(callback.searchParams.get('state'),want.state);assert.equal(callback.protocol,'xsime:');return callback.searchParams.get('code');};
 // The client's own calls carry no cookie.
 const plain={'content-type':'application/json'},trade=(value,extra={})=>post('token',{grantType:'authorization_code',code:value,codeVerifier:verifier,clientId:'ime',redirectUri:'xsime://sign-in',...extra},plain);
 const spent=await code();
 await failure(await trade(spent,{codeVerifier:'w'.repeat(43)}),'account_grant_invalid');await failure(await trade(spent),'account_grant_invalid');
 const tokens=await (await trade(await code())).json();
 assert.deepEqual(Object.keys(tokens).sort(),['accessToken','account','expiresIn','refreshToken','tokenType']);assert.equal(tokens.expiresIn,3600);
 const bearer=access=>({...plain,authorization:'Bearer '+access});
 assert.deepEqual(await (await fetch(base+'/api/account/me',{headers:bearer(tokens.accessToken)})).json(),{account:tokens.account,client:{id:'ime'}});assert.deepEqual(tokens.account,{email:'reader@mail.example',identities:[],membership:null,improve:true});
 // The AI routes take the token in place of the cookie and the CSRF value, against the signed-in allowance.
 const session=await fetch(base+'/api/ai/session',{headers:bearer(tokens.accessToken)});
 assert.equal(session.headers.get('set-cookie'),null);assert.deepEqual({...(await session.json()),day:0,ownKey:0},{csrf:null,signedIn:true,day:0,limit:2,remaining:2,ownKey:0});
 const ask=access=>fetch(base+'/api/ai/chat',{method:'POST',headers:bearer(access),body:JSON.stringify({messages:[{role:'user',content:'问'}]})});
 assert.equal((await ask(tokens.accessToken)).status,200);assert.equal((await ask(tokens.accessToken)).status,200);await failure(await ask(tokens.accessToken),'ai_daily_limit');
 await failure(await ask('rssd_at_'+'x'.repeat(43)),'account_token_invalid');
 // The same route under the address an OpenAI-style client asks for; it counts against the same allowance.
 await failure(await fetch(base+'/api/ai/v1/chat/completions',{method:'POST',headers:{...bearer(tokens.accessToken),'content-type':'application/json'},body:JSON.stringify({messages:[{role:'user',content:'问'}]})}),'ai_daily_limit');
 await failure(await fetch(base+'/api/ai/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),'ai_session_required');
 assert.equal((await fetch(base+'/api/ai/v1/models')).status,404);
 await failure(await fetch(base+'/api/account/me',{headers:plain}),'account_token_invalid');
 // Refreshing replaces both tokens.
 const next=await (await post('token',{grantType:'refresh_token',refreshToken:tokens.refreshToken,clientId:'ime'},plain)).json();
 await failure(await fetch(base+'/api/account/me',{headers:bearer(tokens.accessToken)}),'account_token_invalid');
 assert.equal((await fetch(base+'/api/account/me',{headers:bearer(next.accessToken)})).status,200);
 // A made-up refresh token is refused and harms nothing. One this sign-in has used up ends the sign-in,
 // however many refreshes ago it was replaced.
 await failure(await post('token',{grantType:'refresh_token',refreshToken:'rssd_rt_'+'x'.repeat(43),clientId:'ime'},plain),'account_grant_invalid');
 const third=await (await post('token',{grantType:'refresh_token',refreshToken:next.refreshToken,clientId:'ime'},plain)).json();
 assert.equal((await fetch(base+'/api/account/me',{headers:bearer(third.accessToken)})).status,200);
 await failure(await post('token',{grantType:'refresh_token',refreshToken:tokens.refreshToken,clientId:'ime'},plain),'account_grant_invalid');
 await failure(await fetch(base+'/api/account/me',{headers:bearer(third.accessToken)}),'account_token_invalid');
 await failure(await post('token',{grantType:'refresh_token',refreshToken:third.refreshToken,clientId:'ime'},plain),'account_grant_invalid');
 // Signing out, and a password change, end the client's tokens.
 const fresh=await (await trade(await code())).json();
 assert.deepEqual(await (await post('token/revoke',{refreshToken:fresh.refreshToken},plain)).json(),{signedIn:false});
 await failure(await fetch(base+'/api/account/me',{headers:bearer(fresh.accessToken)}),'account_token_invalid');
 const again=await (await trade(await code())).json();
 assert.equal((await post('password',{current:'long enough',password:'another one'})).status,201);
 await failure(await fetch(base+'/api/account/me',{headers:bearer(again.accessToken)}),'account_token_invalid');
 await failure(await post('token',{grantType:'password'},plain),'account_invalid_request');
});

test('the mock has the switch for improving the AI, for a page and for a client',async t=>{
 const {createHash}=await import('node:crypto');
 const {base,open}=await start(t,{clients:[{id:'ime',name:'输入法',redirectUris:['xsime://sign-in']}]}),b=await open();
 const cookies=[b.cookie],page=()=>({'content-type':'application/json',cookie:cookies.join('; '),'x-rssd-csrf':b.session.csrf});
 const post=(route,body,headers=page())=>fetch(base+'/api/account/'+route,{method:'POST',headers,body:JSON.stringify(body)});
 const improve=async()=>(await (await fetch(base+'/api/account/session',{headers:page()})).json()).account.improve;
 await failure(await post('improve',{agree:false}),'account_sign_in_required');
 const typed={email:'reader@mail.example',password:'long enough'};
 cookies.push((await post('register',typed)).headers.get('set-cookie').split(';')[0]);assert.equal(await improve(),true);
 const off=await post('improve',{agree:false,notice:'2'});assert.equal(off.status,201);assert.deepEqual(await off.json(),{improve:false});assert.equal(await improve(),false);
 for(const body of [{},{agree:'no'},{agree:0},{agree:null},{agree:true,notice:'第二版'},{agree:true,more:1}])await failure(await post('improve',body),'account_invalid_request');
 await failure(await post('improve',{agree:true},{...page(),'x-rssd-csrf':'0'}),'account_session_required');assert.equal(await improve(),false);
 // A client has the same switch by its token alone, and is told of it with the token and by `me`.
 const verifier='v'.repeat(43),want={clientId:'ime',redirectUri:'xsime://sign-in',codeChallenge:createHash('sha256').update(verifier).digest('base64url'),codeChallengeMethod:'S256',state:'state-0123456789'};
 const code=new URL((await (await post('authorize',want)).json()).callback).searchParams.get('code'),plain={'content-type':'application/json'};
 const tokens=await (await post('token',{grantType:'authorization_code',code,codeVerifier:verifier,clientId:'ime',redirectUri:'xsime://sign-in'},plain)).json(),client={...plain,authorization:'Bearer '+tokens.accessToken};
 assert.equal(tokens.account.improve,false);
 assert.deepEqual(await (await post('improve',{agree:true},client)).json(),{improve:true});assert.equal(await improve(),true);
 assert.equal((await (await fetch(base+'/api/account/me',{headers:client})).json()).account.improve,true);
 await failure(await post('improve',{agree:true},{...plain,authorization:'Bearer rssd_at_'+'x'.repeat(43)}),'account_token_invalid');
 // A new account under the same address begins where every account begins.
 await post('improve',{agree:false});assert.equal((await post('delete',{password:typed.password})).status,201);cookies.splice(1);
 cookies.push((await post('register',typed)).headers.get('set-cookie').split(';')[0]);assert.equal(await improve(),true);
 // A refusal for content, to try an application's words for it.
 await failure(await fetch(base+'/api/ai/chat',{method:'POST',headers:page(),body:JSON.stringify({request_source:'typing',messages:[{role:'user',content:'/fail ai_content_refused'}]})}),'ai_content_refused');
});

test('the mock deletes an account from the page and from a client, with the password',async t=>{
 const {createHash}=await import('node:crypto');
 const clients=[{id:'ime',name:'输入法',redirectUris:['xsime://sign-in']}];
 const {base,open}=await start(t,{clients}),b=await open(),other=await open();
 const post=(who,route,body,extra='')=>fetch(base+'/api/account/'+route,{method:'POST',headers:{...who.headers,cookie:who.cookie+extra},body:JSON.stringify(body)});
 const session=async(who,extra)=>(await (await fetch(base+'/api/account/session',{headers:{cookie:who.cookie+extra}})).json()).signedIn;
 const kept=response=>'; '+response.headers.get('set-cookie').split(';')[0];
 const first=kept(await post(b,'register',{email:'reader@mail.example',password:'long enough'}));
 const second=kept(await post(other,'sign-in',{email:'reader@mail.example',password:'long enough'}));
 await failure(await post(other,'delete',{password:'long enough'}),'account_sign_in_required');
 await failure(await post(b,'delete',{password:'not this'},first),'account_wrong_password');
 await failure(await fetch(base+'/api/account/delete',{method:'POST',headers:{'content-type':'application/json',cookie:b.cookie+first},body:'{"password":"long enough"}'}),'account_session_required');
 const gone=await post(b,'delete',{password:'long enough'},first);
 assert.equal(gone.status,201);assert.match(gone.headers.get('set-cookie'),/Max-Age=0/);assert.deepEqual(await gone.json(),{deleted:true,signedIn:false,account:null});
 assert.equal(await session(b,first),false);assert.equal(await session(other,second),false);
 await failure(await post(other,'sign-in',{email:'reader@mail.example',password:'long enough'}),'account_sign_in_failed');
 // From a client: its access token names the account.
 const made=kept(await post(b,'register',{email:'reader@mail.example',password:'long enough'}));
 const verifier='v'.repeat(43),want={clientId:'ime',redirectUri:'xsime://sign-in',codeChallenge:createHash('sha256').update(verifier).digest('base64url'),codeChallengeMethod:'S256',state:'state-0123456789'};
 const code=new URL((await (await post(b,'authorize',want,made)).json()).callback).searchParams.get('code');
 const plain={'content-type':'application/json'};
 const tokens=await (await fetch(base+'/api/account/token',{method:'POST',headers:plain,body:JSON.stringify({grantType:'authorization_code',code,codeVerifier:verifier,clientId:'ime',redirectUri:'xsime://sign-in'})})).json();
 const remove=(access,password)=>fetch(base+'/api/account/delete',{method:'POST',headers:{...plain,authorization:'Bearer '+access},body:JSON.stringify({password})});
 await failure(await remove('rssd_at_'+'x'.repeat(43),'long enough'),'account_token_invalid');
 await failure(await remove(tokens.accessToken,'not this'),'account_wrong_password');
 const byClient=await remove(tokens.accessToken,'long enough');
 assert.equal(byClient.status,201);assert.equal(byClient.headers.get('set-cookie'),null);assert.deepEqual(await byClient.json(),{deleted:true,signedIn:false,account:null});
 await failure(await fetch(base+'/api/account/me',{headers:{...plain,authorization:'Bearer '+tokens.accessToken}}),'account_token_invalid');
 assert.equal(await session(b,made),false);
});

test('with --email-codes the mock prints a code instead of mailing it, and registering and resetting need it',async t=>{
 const {base,open}=await start(t,{emailCodes:true}),b=await open();
 const post=(route,body)=>fetch(base+'/api/account/'+route,{method:'POST',headers:b.headers,body:JSON.stringify(body)});
 const latest=async purpose=>(await (await fetch(base+'/mock/email-code?email=reader@mail.example&purpose='+purpose)).json()).code;
 assert.equal((await (await fetch(base+'/api/account/session',{headers:{cookie:b.cookie}})).json()).emailCodes,true);
 await failure(await post('register',{email:'reader@mail.example',password:'long enough'}),'account_email_code_invalid');
 const log=t.mock.method(console,'log',()=>{});
 assert.deepEqual(await (await post('email-code',{email:'Reader@mail.example',purpose:'register'})).json(),{sent:true,expiresIn:900});
 const code=await latest('register');assert.match(code,/^\d{6}$/);assert(log.mock.calls[0].arguments[0].includes(code));
 assert.equal((await post('register',{email:'reader@mail.example',password:'long enough',code})).status,201);
 await failure(await post('email-code',{email:'reader@mail.example',purpose:'register'}),'account_email_taken');
 // Nothing is mailed to an address without an account, and the answer is the same.
 assert.deepEqual(await (await post('email-code',{email:'nobody@mail.example',purpose:'reset'})).json(),{sent:true,expiresIn:900});
 assert.equal((await fetch(base+'/mock/email-code?email=nobody@mail.example&purpose=reset')).status,404);
 await post('email-code',{email:'reader@mail.example',purpose:'reset'});
 const reset=await latest('reset');
 await failure(await post('password/reset',{email:'reader@mail.example',code:reset==='000000'?'111111':'000000',password:'another one'}),'account_email_code_invalid');
 assert.deepEqual(await (await post('password/reset',{email:'reader@mail.example',code:reset,password:'another one'})).json(),{signedIn:false,account:null});
 assert.equal((await post('sign-in',{email:'reader@mail.example',password:'another one'})).status,201);
 // Without the option the route is off and registering takes no code.
 const plain=await start(t),visitor=await plain.open();
 await failure(await fetch(plain.base+'/api/account/email-code',{method:'POST',headers:visitor.headers,body:JSON.stringify({email:'reader@mail.example',purpose:'register'})}),'account_email_codes_off');
});

test('the mock answers the messages format the way the Center turns it',async t=>{
 const {base,open}=await start(t,{models:['fast'],daily:3}),b=await open();
 const ask=(extra={},path='/api/ai/v1/messages')=>fetch(base+path,{method:'POST',headers:b.headers,body:JSON.stringify({model:'xsime-ai',max_tokens:200,system:'只回文字',messages:[{role:'user',content:[{type:'text',text:'今日宜忌'}]}],stream:true,...extra})});
 const answer=await ask();assert.equal(answer.status,200);assert.match(answer.headers.get('content-type'),/^text\/event-stream/);
 const events=(await answer.text()).split('\n\n').filter(Boolean).map(block=>{const [head,data]=block.split('\n');const value=JSON.parse(data.slice(6));assert.equal(head,'event: '+value.type);return value;});
 assert.deepEqual([events[0].type,events[1].type,events.at(-3).type,events.at(-2).type,events.at(-1).type],['message_start','content_block_start','content_block_stop','message_delta','message_stop']);
 assert.equal(events[0].message.model,'xsime-ai');assert.match(events.filter(event=>event.delta?.type==='text_delta').map(event=>event.delta.text).join(''),/今日宜忌/);
 const whole=await (await ask({stream:false},'/api/ai/messages')).json();
 assert.equal(whole.type,'message');assert.equal(whole.model,'xsime-ai');assert.match(whole.content[0].text,/今日宜忌/);assert.equal(whole.stop_reason,'end_turn');
 const refused=await ask({messages:[{role:'user',content:'/fail ai_daily_limit'}]});
 assert.equal(refused.status,429);assert.deepEqual(await refused.json(),{type:'error',error:{type:'rate_limit_error',code:'ai_daily_limit',message:ERRORS.ai_daily_limit[1]}});
});

test('with a platform the mock serves its users by the platform\'s token alone, across origins',async t=>{
 const forum='http://127.0.0.1:5187',{base,server,open}=await start(t,{daily:0,platform:{id:'linuxdo',origin:forum,appId:MOCK_APP_ID,daily:2,sandbox:false}});
 const route=base+'/api/ai/platform/linuxdo/chat',body=JSON.stringify({messages:[{role:'user',content:'问一卦'}],stream:false,model:'app-model'});
 const ask=(authorization,extra={})=>fetch(extra.url||route,{method:'POST',headers:{'content-type':'application/json',origin:forum,...(authorization?{authorization}:{})},body:extra.body||body});
 // The preflight carries no token and names the one origin; nothing allows credentials.
 const preflight=await fetch(route,{method:'OPTIONS',headers:{origin:forum,'access-control-request-method':'POST'}});
 assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),forum);assert.equal(preflight.headers.get('access-control-allow-headers'),'Authorization, Content-Type');
 assert.equal(preflight.headers.get('access-control-allow-credentials'),null);
 // The mock's forum signs a token for a user; the same token serves again until it expires.
 const issued=await (await fetch(base+'/mock/platform/linuxdo/token',{method:'POST',body:JSON.stringify({sub:'1001'})})).json();
 const first=await ask(issued.authorization);assert.equal(first.status,200);assert.equal(first.headers.get('access-control-allow-origin'),forum);
 const answer=await first.json();assert.match(answer.choices[0].message.content,/问一卦/);assert.equal(answer.model,'app-model');
 assert.equal((await ask(issued.authorization)).status,200);
 await failure(await ask(issued.authorization),'ai_daily_limit');
 // Another forum user has an allowance of their own; anonymous use being closed does not touch platform users.
 assert.equal((await ask(server.platformToken(base,{sub:'2002'}))).status,200);
 // Refusals carry the origin too, so the page can read them.
 const none=await ask(null);assert.equal(none.headers.get('access-control-allow-origin'),forum);await failure(none,'platform_auth_failed');
 for(const claims of [{channel:'sandbox'},{appId:'00000000-0000-7000-8000-000000000001'},{expiresIn:-1},{path:'/api/ai/chat'},{sub:'abc'}])await failure(await ask(server.platformToken(base,{sub:'3003',...claims})),'platform_auth_failed');
 await failure(await ask(server.platformToken(base,{sub:'3003'}),{url:route+'?x=1'}),'platform_auth_failed');
 // Another signature. Its first character is changed: the last ones hold few of its bits, and could stay what they mean.
 await failure(await ask(issued.authorization.replace(/\.([^.])([^.]*)$/,(whole,first,rest)=>'.'+(first==='A'?'B':'A')+rest)),'platform_auth_failed');
 // A page session does not open the platform's route, and the platform's token does not open the page's.
 const b=await open();
 await failure(await fetch(route,{method:'POST',headers:b.headers,body}),'platform_auth_failed');
 await failure(await fetch(base+'/api/ai/chat',{method:'POST',headers:{'content-type':'application/json',authorization:server.platformToken(base,{sub:'4004'})},body}),'ai_session_required');
 // "/fail <code>" and own keys work as on the page's route.
 await failure(await ask(server.platformToken(base,{sub:'5005'}),{body:JSON.stringify({messages:[{role:'user',content:'/fail ai_busy'}]})}),'ai_busy');
 await failure(await ask(server.platformToken(base,{sub:'5005'}),{body:JSON.stringify({messages:[{role:'user',content:'问'}],api_key:'sk-x',base_url:'https://models.example/v1'})}),'ai_own_key_disabled');
});
test('the sandbox channel is let in only with the switch, and the route is absent without a platform',async t=>{
 const {base,server}=await start(t,{platform:{id:'linuxdo',origin:null,appId:MOCK_APP_ID,daily:0,sandbox:true}}),route=base+'/api/ai/platform/linuxdo/chat';
 const ask=(authorization,extra={})=>fetch(route,{method:'POST',headers:{'content-type':'application/json',authorization},body:JSON.stringify({messages:[{role:'user',content:'问'}],...extra})});
 // With no paid allowance a platform user is told the day is used up, not to sign in.
 await failure(await ask(server.platformToken(base,{channel:'sandbox'})),'ai_daily_limit');
 const plain=await start(t);
 assert.equal((await fetch(plain.base+'/api/ai/platform/linuxdo/chat',{method:'POST',body:'{}'})).status,404);
 assert.equal((await fetch(plain.base+'/mock/platform/linuxdo/token',{method:'POST',body:'{}'})).status,404);
});

// A browser at the mock: it keeps cookies and follows no redirect by itself.
function visitor(base,session){
 const jar=new Map(session?[session.cookie.split('=')]:[]);
 const keep=response=>{for(const set of response.headers.getSetCookie()){const [pair]=set.split(';'),at=pair.indexOf('='),name=pair.slice(0,at);if(/Max-Age=0/.test(set))jar.delete(name);else jar.set(name,pair.slice(at+1));}return response;};
 const cookie=()=>[...jar].map(([name,value])=>name+'='+value).join('; ');
 const get=async path=>keep(await fetch(base+path,{headers:{cookie:cookie()},redirect:'manual'}));
 const post=async(route,body,csrf)=>keep(await fetch(base+'/api/account/'+route,{method:'POST',headers:{'content-type':'application/json',cookie:cookie(),'x-rssd-csrf':csrf},body:JSON.stringify(body)}));
 // The whole trip: to the platform, agreeing there as `who`, and back. Answers the last redirect.
 const through=async(who,from='')=>{
  const started=await get('/api/account/oauth/linuxdo/start'+from),state=new URL(started.headers.get('location'),base).searchParams.get('state');
  const agreed=await get('/mock/oauth/linuxdo/approve?'+new URLSearchParams({state,sub:who.sub,name:who.name}));
  return get(agreed.headers.get('location'));
 };
 return {jar,get,post,through,session:async()=>(await get('/api/account/session')).json()};
}
test('with identities the mock signs a visitor in through its own stand-in for the platform',async t=>{
 const {base,open}=await start(t,{identities:['linuxdo']}),opened=await open(),b=visitor(base,opened),csrf=opened.session.csrf;
 assert.deepEqual((await b.session()).providers,['linuxdo']);
 // The start sends the browser to the consent page with a state, and keeps the state in a short cookie.
 // A version of the notice may come along; one of another form goes back to the page with the reason.
 assert.match((await b.get('/api/account/oauth/linuxdo/start?return=%2Faccount%2F&notice=2')).headers.get('location'),/^\/mock\/oauth\/linuxdo\/authorize\?/);
 assert.equal((await b.get('/api/account/oauth/linuxdo/start?return=%2Faccount%2F&notice=%20')).headers.get('location'),'/account/?account_error=account_invalid_request');
 const started=await b.get('/api/account/oauth/linuxdo/start?return=%2Fapps%2Fdivination%2F%3Ftab%3Dme');
 assert.equal(started.status,302);const consent=new URL(started.headers.get('location'),base);
 assert.equal(consent.pathname,'/mock/oauth/linuxdo/authorize');assert.equal(consent.searchParams.get('redirect_uri'),'/api/account/oauth/linuxdo/callback');
 for(const attr of ['rssd-oauth-mock=','HttpOnly','SameSite=Lax','Max-Age=600'])assert(started.headers.get('set-cookie').includes(attr),attr);
 const page=await b.get(consent.pathname+consent.search);assert.equal(page.status,200);assert.match(await page.text(),/假的授权页/);
 const agreed=await b.get('/mock/oauth/linuxdo/approve?'+new URLSearchParams({state:consent.searchParams.get('state'),sub:'1001',name:'neo'}));
 assert.match(agreed.headers.get('location'),/^\/api\/account\/oauth\/linuxdo\/callback\?code=mock_code_[0-9a-f]+&state=/);
 const back=await b.get(agreed.headers.get('location'));
 assert.equal(back.status,302);assert.equal(back.headers.get('location'),'/apps/divination/?tab=me');assert(b.jar.has('rssd-account-mock'));assert(!b.jar.has('rssd-oauth-mock'));
 // An account with no address and no password, known by who it is there.
 assert.deepEqual((await b.session()).account,{email:null,identities:[{platform:'linuxdo',label:'neo'}],membership:null,improve:true});
 await failure(await b.post('password',{current:'',password:'long enough'},csrf),'account_no_password');
 // A code works once, and only in the browser that started.
 await failure(await fetch(base+agreed.headers.get('location'),{redirect:'manual'}).then(r=>({status:403,json:async()=>({error:{code:new URL(r.headers.get('location'),base).searchParams.get('account_error'),message:'登录请求已过期，请重新开始'}})})),'account_identity_state');
 const other=visitor(base,await open());assert.equal((await other.through({sub:'1001',name:'the-one'})).headers.get('location'),'/account/');
 assert.deepEqual((await other.session()).account,{email:null,identities:[{platform:'linuxdo',label:'the-one'}],membership:null,improve:true});
 // What it chose before it had an address stays its choice.
 assert.deepEqual(await (await b.post('improve',{agree:false},csrf)).json(),{improve:false});
 const denied=await other.get('/api/account/oauth/linuxdo/callback?error=access_denied&state=x');assert.match(denied.headers.get('location'),/^\/account\/\?account_error=account_identity_state$/);
 // It adds an address and a password, once, and then signs in either way.
 const taken=visitor(base,await open()),takenSession=await taken.session();await taken.post('register',{email:'held@mail.example',password:'long enough'},takenSession.csrf);
 await failure(await b.post('credentials',{email:'held@mail.example',password:'long enough'},csrf),'account_email_taken');
 const added=await b.post('credentials',{email:'neo@mail.example',password:'long enough'},csrf);
 assert.deepEqual(await added.json(),{signedIn:true,account:{email:'neo@mail.example',identities:[{platform:'linuxdo',label:'the-one'}]}});
 await failure(await b.post('credentials',{email:'again@mail.example',password:'long enough'},csrf),'account_credentials_set');
 const same=(await other.session()).account;assert.equal(same.email,'neo@mail.example','the other browser is the same account');assert.equal(same.improve,false);
 const third=visitor(base,await open()),thirdSession=await third.session();
 assert.equal((await third.post('sign-in',{email:'neo@mail.example',password:'long enough'},thirdSession.csrf)).status,201);
 // An account with a password links the platform to itself; an identity is one account's only.
 assert.match((await taken.through({sub:'1001',name:'neo'})).headers.get('location'),/account_error=account_identity_taken$/);
 assert.equal((await taken.through({sub:'2002',name:'trinity'})).headers.get('location'),'/account/');
 assert.deepEqual((await taken.session()).account,{email:'held@mail.example',identities:[{platform:'linuxdo',label:'trinity'}],membership:null,improve:true});
 assert.match((await taken.through({sub:'3003',name:'smith'})).headers.get('location'),/account_error=account_identity_exists$/);
 // A return that leaves the site is not followed.
 const away=visitor(base,await open());assert.equal((await away.through({sub:'4004',name:'cypher'},'?return=https%3A%2F%2Fevil.example%2F')).headers.get('location'),'/account/');
});
test('the mock deletes an account without a password only just after a platform sign-in, and keeps strangers out where told',async t=>{
 let at=Date.parse('2026-12-22T04:00:00Z');
 const {base,open}=await start(t,{identities:['linuxdo'],now:()=>at}),opened=await open(),b=visitor(base,opened),csrf=opened.session.csrf;
 await b.through({sub:'1001',name:'neo'});at+=10*60000+1;
 await failure(await b.post('delete',{},csrf),'account_reauth_required');
 // Signing in with the platform again, while signed in, is what makes it fresh.
 assert.equal((await b.through({sub:'1001',name:'neo'})).headers.get('location'),'/account/');
 assert.deepEqual(await (await b.post('delete',{},csrf)).json(),{deleted:true,signedIn:false,account:null});
 assert.equal((await b.session()).signedIn,false);
 // The same person afterwards is a new account, with no address again.
 await b.through({sub:'1001',name:'neo'});assert.deepEqual((await b.session()).account,{email:null,identities:[{platform:'linuxdo',label:'neo'}],membership:null,improve:true});
 // Registration closed, or making accounts off: only someone already linked gets in.
 const closed=await start(t,{identities:['linuxdo'],registration:false}),c=visitor(closed.base,await closed.open());
 assert.match((await c.through({sub:'1',name:'a'})).headers.get('location'),/account_error=account_registration_closed$/);
 const linkedOnly=await start(t,{identities:['linuxdo'],identityCreate:false}),d=visitor(linkedOnly.base,await linkedOnly.open());
 assert.match((await d.through({sub:'1',name:'a'})).headers.get('location'),/account_error=account_identity_unknown$/);
 // Without the option none of it is there.
 const plain=await start(t);
 await failure(await fetch(plain.base+'/api/account/oauth/linuxdo/start',{redirect:'manual'}),'service_unavailable');
 assert.equal((await fetch(plain.base+'/mock/oauth/linuxdo/authorize')).status,404);
});
