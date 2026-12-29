// Firebase SDK v10 modular initialization for Webnocks CRM (/crm)
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore,
  enableIndexedDbPersistence
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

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
```[cite: 12]

* Click **Commit changes** to save the file.

## 2. Quick Sanity Checks Before Testing
* **Firestore Admin Doc:** Confirm `/users/GageEOlxpbOWQAe8lWJPFkW8FDu1` has `email`, `fullName`, `role: "admin"`, and `status: "active"`[cite: 9, 11].
* **Authorized Domains:** In **Firebase Console > Authentication > Settings > Authorized domains**, verify your CRM domain(s) are listed.

## 3. Live Login Test
* Open your CRM site and do a hard refresh (`Ctrl + Shift + R`).
* Sign in with `admin@webnocks.work` and check `#dashboard`, `#leaves`, `#helpdesk`, `#reports`, and `#admin`.
* If anything fails, share the console error or screenshot.
