self.addEventListener('push', event => {
  if (!event.data) return;
  event.waitUntil((async () => {
    const {client_id, ids} = event.data.json();
    const request = (action, batch) => fetch('/api/notifications/push', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({action, client_id, ids: batch}),
    });
    const verification = await request('verify', ids);
    if (!verification.ok) return;
    const result = await verification.json();
    if (!result.ids.length) return;
    const tag = 'repaid-notice-' + result.ids.at(-1);
    if (!(await self.registration.getNotifications({tag})).length) {
      await self.registration.showNotification('تعمیرکار', {body: 'اعلان تازه در صندوق اعلان‌ها', tag, silent: true});
    }
    const receipt = await request('shown', result.ids);
    if (!receipt.ok) throw new Error('Notification receipt unavailable');
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    if (windows.length) {
      const client = await windows[0].focus();
      client.postMessage({type: 'repaid:open-notifications'});
    } else {
      await self.clients.openWindow('/workspace?notifications=1');
    }
  })());
});
