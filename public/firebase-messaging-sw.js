importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: 'AIzaSyAewFSUenDT3yCWv8GvvFjcL2oJEUr9FQs',
  authDomain: 'vasketid-fa35d.firebaseapp.com',
  projectId: 'vasketid-fa35d',
  storageBucket: 'vasketid-fa35d.firebasestorage.app',
  messagingSenderId: '371515626530',
  appId: '1:371515626530:web:057901ca24490ed507267b',
});

// Initializing messaging activates the FCM SDK's built-in background handler,
// which automatically displays notifications using the webpush.notification
// fields sent by the server. No explicit onBackgroundMessage handler is needed —
// adding one causes iOS PWA to show duplicate notifications.
firebase.messaging();
