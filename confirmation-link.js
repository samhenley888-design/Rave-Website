const publicOrigin='https://nashvilleraves.com';

export function confirmationLink(sessionId, configuredUrl=process.env.APP_URL){
 let origin=publicOrigin;
 try{
  const url=new URL(configuredUrl);
  const local=/^(localhost|.*\.localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1\])$/i.test(url.hostname);
  if(url.protocol==='https:'&&!local&&!url.username&&!url.password)origin=url.origin;
 }catch{ /* Missing or invalid configuration uses the public website. */ }
 const link=new URL('/success',origin);
 link.searchParams.set('session_id',sessionId);
 return link.href;
}
