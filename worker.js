self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("Ritm", {
    body: "Ai o actualizare în Ritm.",
    icon: "/icon-192.png",
    tag: "ritm-together",
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const app = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (app && "navigate" in app) {
      const navigated = await app.navigate("/#impreuna");
      await navigated?.focus();
    } else {
      await self.clients.openWindow("/#impreuna");
    }
  })());
});
