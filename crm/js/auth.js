// Authentication, onboarding, and route guard for Webnocks CRM
import {
  auth,
  db,
  googleProvider
} from "./firebase-config.js";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  addDoc,
  collection,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ADMIN_EMAIL = "admin@webnocks.work";

function normalizeEmail(email) {
  return (email || "").trim().toLowerCase();
}

// Email verification exemption applies strictly to the primary admin account.
function isEmailVerificationExempt(user) {
  return normalizeEmail(user?.email) === ADMIN_EMAIL;
}

function getSessionMeta() {
  if (typeof navigator === "undefined") return {};
  return {
    platform: navigator.platform || "unknown",
    language: navigator.language || "en",
    userAgent: navigator.userAgent || "unknown",
    screen:
      typeof window !== "undefined"
        ? `${window.screen?.width || 0}x${window.screen?.height || 0}`
        : "unknown",
    clientTime: new Date().toISOString()
  };
}

function showAlert(el, message, type = "error") {
  if (!el) return;
  el.textContent = message;
  el.className = `alert-box alert-${type}`;
  el.classList.remove("hidden");
}

function hideAlert(el) {
  if (!el) return;
  el.textContent = "";
  el.classList.add("hidden");
}

export async function logActivity(actorUid, action, targetType, targetId, details = {}) {
  try {
    await addDoc(collection(db, "activityLogs"), {
      actorUid,
      action,
      targetType,
      targetId,
      details,
      sessionMeta: getSessionMeta(),
      createdAt: serverTimestamp()
    });
  } catch (err) {
    console.warn("Activity log skipped:", err?.code || err);
  }
}

export async function getUserProfile(uid) {
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

export async function signOutUser(redirectToIndex = false) {
  await signOut(auth);
  if (redirectToIndex) {
    window.location.replace("./index.html");
  }
}

// Guard for crm/app.html
export function requireAuthenticatedSession(onReady) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      window.location.replace("./index.html");
      return;
    }

    try {
      await user.reload();
    } catch (err) {
      console.warn("Session reload skipped:", err?.code || err);
    }

    if (!user.emailVerified && !isEmailVerificationExempt(user)) {
      await signOut(auth);
      window.location.replace("./index.html?verify=required");
      return;
    }

    const profile = await getUserProfile(user.uid);
    if (!profile) {
      await signOut(auth);
      window.location.replace("./index.html?error=no_profile");
      return;
    }

    if (profile.status === "disabled") {
      await signOut(auth);
      window.location.replace("./index.html?error=disabled");
      return;
    }

    if (profile.status === "pending") {
      await signOut(auth);
      window.location.replace("./index.html?error=pending");
      return;
    }

    onReady({ user, profile });
  });
}

// Initialize login/signup page when on crm/index.html
function initAuthPage() {
  const signInForm = document.getElementById("signInForm");
  if (!signInForm) return;

  const signUpForm = document.getElementById("signUpForm");
  const tabButtons = document.querySelectorAll(".tab-btn");
  const roleSelect = document.getElementById("signUpRoleType");
  const inviteCodeGroup = document.getElementById("inviteCodeGroup");
  const inviteCodeInput = document.getElementById("inviteCodeInput");
  const forgotBtn = document.getElementById("forgotPasswordBtn");
  const resendBtn = document.getElementById("resendVerifyBtn");
  const googleBtn = document.getElementById("googleSignInBtn");
  const alertBox = document.getElementById("authAlert");

  let lastUnverifiedUser = null;

  const params = new URLSearchParams(window.location.search);
  if (params.get("verify") === "required") {
    showAlert(alertBox, "Please verify your email address before signing in.", "warning");
  } else if (params.get("error") === "disabled") {
    showAlert(alertBox, "Your account has been disabled by an administrator.", "error");
  } else if (params.get("error") === "pending") {
    showAlert(alertBox, "Your management account is pending admin approval.", "warning");
  } else if (params.get("error") === "no_profile") {
    showAlert(alertBox, "Account profile not found. Contact administrator.", "error");
  }

  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      tabButtons.forEach((b) => b.classList.toggle("active", b === btn));
      signInForm.classList.toggle("hidden", target !== "signin");
      signUpForm.classList.toggle("hidden", target !== "signup");
      hideAlert(alertBox);
    });
  });

  const syncInviteVisibility = () => {
    const isEmployee = roleSelect?.value === "employee";
    inviteCodeGroup?.classList.toggle("hidden", !isEmployee);
    if (inviteCodeInput) {
      inviteCodeInput.required = isEmployee;
    }
  };
  roleSelect?.addEventListener("change", syncInviteVisibility);
  syncInviteVisibility();

  signInForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideAlert(alertBox);
    resendBtn?.classList.add("hidden");

    const email = normalizeEmail(signInForm.email.value);
    const password = signInForm.password.value;

    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      try {
        await cred.user.reload();
      } catch (err) {
        console.warn("User reload skipped:", err?.code || err);
      }

      if (!cred.user.emailVerified && !isEmailVerificationExempt(cred.user)) {
        lastUnverifiedUser = cred.user;
        resendBtn?.classList.remove("hidden");
        await signOut(auth);
        showAlert(alertBox, "Email not verified yet. Please check your inbox or resend verification.", "warning");
        return;
      }

      const profile = await getUserProfile(cred.user.uid);
      if (!profile) {
        await signOut(auth);
        showAlert(alertBox, "Profile record is missing. Contact an administrator.", "error");
        return;
      }

      if (profile.status === "disabled") {
        await signOut(auth);
        showAlert(alertBox, "Your account is disabled.", "error");
        return;
      }

      if (profile.status === "pending") {
        await signOut(auth);
        showAlert(alertBox, "Your account is awaiting admin approval.", "warning");
        return;
      }

      await setDoc(
        doc(db, "users", cred.user.uid),
        {
          lastLoginAt: serverTimestamp(),
          lastLoginMethod: "password",
          lastSessionMeta: getSessionMeta()
        },
        { merge: true }
      );

      await logActivity(cred.user.uid, "auth.signin", "user", cred.user.uid, { method: "password" });
      window.location.replace("./app.html");
    } catch (err) {
      showAlert(alertBox, err?.message || "Unable to sign in.", "error");
    }
  });

  signUpForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideAlert(alertBox);

    const fullName = signUpForm.fullName.value.trim();
    const email = normalizeEmail(signUpForm.email.value);
    const password = signUpForm.password.value;
    const roleType = roleSelect.value;
    const inviteCode = (inviteCodeInput?.value || "").trim().toUpperCase();

    if (email === ADMIN_EMAIL) {
      showAlert(alertBox, "Admin account cannot be self-registered here.", "error");
      return;
    }

    if (roleType === "employee" && !inviteCode) {
      showAlert(alertBox, "Employee sign-up requires an invite code.", "error");
      return;
    }

    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: fullName });
      await sendEmailVerification(cred.user);

      const initialStatus = roleType === "management" ? "pending" : "pending_code_verification";

      await setDoc(doc(db, "users", cred.user.uid), {
        uid: cred.user.uid,
        fullName,
        email,
        role: roleType,
        status: initialStatus,
        inviteCodeSubmitted: roleType === "employee" ? inviteCode : null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      await logActivity(cred.user.uid, "auth.signup", "user", cred.user.uid, {
        requestedRole: roleType,
        status: initialStatus
      });

      await signOut(auth);
      showAlert(
        alertBox,
        roleType === "management"
          ? "Account created. Verify your email, then wait for admin approval."
          : "Account created. Verify your email and wait for admin invite code validation.",
        "success"
      );
      signUpForm.reset();
      syncInviteVisibility();
    } catch (err) {
      showAlert(alertBox, err?.message || "Unable to create account.", "error");
    }
  });

  forgotBtn?.addEventListener("click", async () => {
    hideAlert(alertBox);
    const email = normalizeEmail(signInForm.email.value);
    if (!email) {
      showAlert(alertBox, "Enter your work email first to reset password.", "warning");
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email);
      showAlert(alertBox, "Password reset link sent to your email.", "success");
    } catch (err) {
      showAlert(alertBox, err?.message || "Could not send reset email.", "error");
    }
  });

  resendBtn?.addEventListener("click", async () => {
    if (!lastUnverifiedUser) return;
    try {
      await sendEmailVerification(lastUnverifiedUser);
      showAlert(alertBox, "Verification email resent.", "success");
    } catch (err) {
      showAlert(alertBox, err?.message || "Could not resend verification email.", "error");
    }
  });

  googleBtn?.addEventListener("click", async () => {
    hideAlert(alertBox);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const email = normalizeEmail(cred.user.email);
      const existing = await getUserProfile(cred.user.uid);

      if (!existing) {
        const isAdminEmail = email === ADMIN_EMAIL;
        await setDoc(doc(db, "users", cred.user.uid), {
          uid: cred.user.uid,
          fullName: cred.user.displayName || email,
          email,
          role: isAdminEmail ? "admin" : "management",
          status: isAdminEmail ? "active" : "pending",
          provider: "google",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }

      const profile = await getUserProfile(cred.user.uid);
      if (!profile || profile.status !== "active") {
        await signOut(auth);
        showAlert(alertBox, "Account is pending approval or disabled.", "warning");
        return;
      }

      await setDoc(
        doc(db, "users", cred.user.uid),
        {
          lastLoginAt: serverTimestamp(),
          lastLoginMethod: "google",
          lastSessionMeta: getSessionMeta()
        },
        { merge: true }
      );

      await logActivity(cred.user.uid, "auth.signin", "user", cred.user.uid, { method: "google" });
      window.location.replace("./app.html");
    } catch (err) {
      showAlert(alertBox, err?.message || "Google sign-in failed.", "error");
    }
  });
}

initAuthPage();
