import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { getMessaging, isSupported } from 'firebase/messaging';

const firebaseConfig = {
  apiKey: 'AIzaSyAewFSUenDT3yCWv8GvvFjcL2oJEUr9FQs',
  authDomain: 'vasketid-fa35d.firebaseapp.com',
  projectId: 'vasketid-fa35d',
  storageBucket: 'vasketid-fa35d.firebasestorage.app',
  messagingSenderId: '371515626530',
  appId: '1:371515626530:web:057901ca24490ed507267b',
  measurementId: 'G-0YW2CY29KX',
};

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);

export const messagingPromise = isSupported().then((supported) =>
  supported ? getMessaging(app) : null
);
