/* Notification-only worker: no fetch interception or background timers. */
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const url=new URL('./#notes',self.location.href);
  event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(async clients=>{
    const client=clients.find(c=>new URL(c.url).origin===url.origin&&new URL(c.url).pathname===url.pathname);
    if(client){await client.navigate(url.href);return client.focus()}
    return self.clients.openWindow(url.href);
  }));
});
