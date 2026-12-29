// Firebase SDK v10 modular initialization for Webnocks CRM (/crm)
import { initializeApp } from "[https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js](https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js)";
import {
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  browserLocalPersistence
} from "[https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js](https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js)";
import {
  getFirestore,
  enableIndexedDbPersistence
} from "[https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js](https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js)";

export const firebaseConfig = {
  apiKey: "AIzaSyBOeLSNjBXkjMgtqe3jgOdhNVTu8F0x_14",
  authDomain: "operation-baaz.firebaseapp.com",
  projectId: "operation-baaz",
  storageBucket: "operation-baaz.firebasestorage.app",
  messagingSenderId: "229131380430",
  appId: "1:229131380430:web:e9b77b1703ee62a1af929f"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const db = getFirestore(app);

setPersistence(auth, browserLocalPersistence).catch((error) => {
  console.error("Auth persistence error:", error);
});

enableIndexedDbPersistence(db).catch((error) => {
  if (error.code === "failed-precondition") {
    console.warn("Firestore persistence unavailable in multiple tabs.");
  } else if (error.code === "unimplemented") {
    console.warn("Firestore persistence is not supported in this browser.");
  }
});
