import React, { useState } from "react";
import { KeyRound, Trash2, UserRound } from "lucide-react";
import { EmailAuthProvider, GoogleAuthProvider, linkWithCredential, reauthenticateWithCredential, reauthenticateWithPopup, updatePassword, updateProfile } from "firebase/auth";
import { changeSqlPassword, clearDbClientCaches, collection, db, doc, getDocs, query, serverTimestamp, updateDoc, where, writeBatch } from "../services/dbClient";
import { auth } from "../services/firebase";
import { ConfirmActionModal, Loader, Panel } from "../components/UiPrimitives";
import { formatAuthError } from "./AuthPages";
import {
  capitalizeEach,
  roleLabel,
  recordActivity,
} from "../utils/appHelpers";

export function ProfilePage({ user, profile, currentSchool }) {
  const hasPasswordProvider = user.providerData.some((item) => item.providerId === "password");
  const hasGoogleProvider = user.providerData.some((item) => item.providerId === "google.com");
  const [profileForm, setProfileForm] = useState({
    name: profile.name || user.displayName || "",
    username: profile.username || "",
  });
  const [passwordForm, setPasswordForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [profileMessage, setProfileMessage] = useState("");
  const [profileError, setProfileError] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  async function saveProfile(event) {
    event.preventDefault();
    setProfileError("");
    setProfileMessage("");
    setSavingProfile(true);
    try {
      const name = capitalizeEach(profileForm.name);
      const username = profileForm.username.trim();
      if (!user.isCustomSession) {
        await updateProfile(user, { displayName: name || username || user.displayName || "" });
      }
      const profileDocId = profile.docId || profile.uid || user.uid;
      await updateDoc(doc(db, "users", profileDocId), {
        name,
        username,
        updatedAt: serverTimestamp(),
      });
      setProfileMessage("Profile updated.");
      recordActivity({
        action: "profile.updated",
        actor: profile,
        schoolId: profile.schoolId || null,
        entity: "users",
        entityId: profileDocId,
        details: { name, username },
      });
    } catch (error) {
      setProfileError(error.message || "Profile update failed.");
    } finally {
      setSavingProfile(false);
    }
  }

  async function savePassword(event) {
    event.preventDefault();
    setPasswordError("");
    setPasswordMessage("");
    const newPassword = passwordForm.newPassword;
    if (newPassword.length < 6) {
      setPasswordError("Password must have at least 6 characters.");
      return;
    }
    if (newPassword !== passwordForm.confirmPassword) {
      setPasswordError("New password and confirmation do not match.");
      return;
    }
    if (hasPasswordProvider && !passwordForm.currentPassword) {
      setPasswordError("Enter your current password first.");
      return;
    }
    setSavingPassword(true);
    try {
      if (user.isCustomSession) {
        await changeSqlPassword({
          currentPassword: passwordForm.currentPassword,
          newPassword,
        });
        setPasswordMessage("Password updated. You can continue signing in with email/password.");
      } else if (hasPasswordProvider) {
        const credential = EmailAuthProvider.credential(user.email, passwordForm.currentPassword);
        await reauthenticateWithCredential(user, credential);
        await updatePassword(user, newPassword);
        setPasswordMessage("Password changed. You can continue signing in with email/password.");
      } else {
        const credential = EmailAuthProvider.credential(user.email, newPassword);
        try {
          await linkWithCredential(user, credential);
        } catch (error) {
          if (error.code === "auth/requires-recent-login" && hasGoogleProvider) {
            await reauthenticateWithPopup(user, new GoogleAuthProvider());
            await linkWithCredential(user, credential);
          } else {
            throw error;
          }
        }
        setPasswordMessage("Password set. You can now sign in with Google or email/password.");
      }
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      recordActivity({
        action: hasPasswordProvider ? "profile.password_changed" : "profile.password_set",
        actor: profile,
        schoolId: profile.schoolId || null,
        entity: "users",
        entityId: profile.uid,
        details: { providers: user.providerData.map((item) => item.providerId) },
      });
    } catch (error) {
      setPasswordError(user.isCustomSession ? (error?.message || "Password update failed.") : formatAuthError(error));
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <section className="profile-page">
      <Panel title="User profile">
        <div className="profile-header">
          <div className="profile-avatar"><UserRound size={30} /></div>
          <div>
            <strong>{profile.name || user.displayName || user.email}</strong>
            <span>{user.email}</span>
            <small>{roleLabel(profile.role)}{currentSchool?.name ? ` - ${currentSchool.name}` : ""}</small>
          </div>
        </div>
        <form className="form-grid" onSubmit={saveProfile}>
          <label>Full name<input value={profileForm.name} onChange={(event) => setProfileForm({ ...profileForm, name: event.target.value })} /></label>
          <label>Username<input value={profileForm.username} onChange={(event) => setProfileForm({ ...profileForm, username: event.target.value })} /></label>
          {profileError && <p className="error full-span">{profileError}</p>}
          {profileMessage && <p className="success full-span">{profileMessage}</p>}
          <button className="primary full-span" disabled={savingProfile}>{savingProfile ? <Loader small /> : <UserRound size={17} />} Save profile</button>
        </form>
      </Panel>

      <Panel title={hasPasswordProvider ? "Change password" : "Set password"}>
        <div className="password-provider-note">
          <KeyRound size={18} />
          <span>{hasPasswordProvider ? "This account already supports email/password sign-in." : "This Google account can be linked with an email/password login."}</span>
        </div>
        <form className="form-stack" onSubmit={savePassword}>
          {hasPasswordProvider && (
            <label>Current password<input type="password" value={passwordForm.currentPassword} onChange={(event) => setPasswordForm({ ...passwordForm, currentPassword: event.target.value })} /></label>
          )}
          <label>New password<input required type="password" minLength={6} value={passwordForm.newPassword} onChange={(event) => setPasswordForm({ ...passwordForm, newPassword: event.target.value })} /></label>
          <label>Confirm new password<input required type="password" minLength={6} value={passwordForm.confirmPassword} onChange={(event) => setPasswordForm({ ...passwordForm, confirmPassword: event.target.value })} /></label>
          {passwordError && <p className="error">{passwordError}</p>}
          {passwordMessage && <p className="success">{passwordMessage}</p>}
          <button className="primary" disabled={savingPassword}>{savingPassword ? <Loader small /> : <KeyRound size={17} />} {hasPasswordProvider ? "Change password" : "Set password"}</button>
        </form>
      </Panel>
    </section>
  );
}

export async function deleteCollectionBySchool(collectionName, schoolId) {
  clearDbClientCaches(collectionName);
  const snapshot = await getDocs(query(collection(db, collectionName), where("schoolId", "==", schoolId)));
  let deleted = 0;
  let batch = writeBatch(db);
  let count = 0;
  for (const item of snapshot.docs) {
    const targetRef = item.ref || doc(db, collectionName, item.id);
    batch.delete(targetRef);
    count += 1;
    deleted += 1;
    if (count >= 430) {
      await batch.commit();
      batch = writeBatch(db);
      count = 0;
    }
  }
  if (count > 0) await batch.commit();
  clearDbClientCaches(collectionName);
  return deleted;
}

export function DataCleanup({ schools, profile }) {
  const [schoolId, setSchoolId] = useState("");
  const [cleanupMode, setCleanupMode] = useState("payments");
  const [confirmText, setConfirmText] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const selectedSchool = schools.find((school) => school.id === schoolId);
  const requiredConfirm = cleanupMode === "all" ? "DELETE ALL" : "DELETE PAYMENTS";
  const ready = Boolean(schoolId && confirmText.trim().toUpperCase() === requiredConfirm);
  const actionLabel = cleanupMode === "all" ? "students and payments" : "payments only";

  function requestCleanup(event) {
    event.preventDefault();
    setMessage("");
    setError("");
    if (!schoolId) {
      setError("Select a school first.");
      return;
    }
    if (!ready) {
      setError(`Type ${requiredConfirm} to confirm.`);
      return;
    }
    setConfirmOpen(true);
  }

  async function executeCleanup() {
    setMessage("");
    setError("");
    setBusy(true);
    try {
      const deletedPayments = await deleteCollectionBySchool("payments", schoolId);
      const deletedStudents = cleanupMode === "all" ? await deleteCollectionBySchool("students", schoolId) : 0;
      recordActivity({
        action: cleanupMode === "all" ? "cleanup.students_payments_deleted" : "cleanup.payments_deleted",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: {
          schoolName: selectedSchool?.name || "",
          deletedPayments,
          deletedStudents,
        },
      });
      setMessage(`Deleted ${deletedPayments} payments${cleanupMode === "all" ? ` and ${deletedStudents} students` : ""}.`);
      setConfirmText("");
      setConfirmOpen(false);
    } catch (err) {
      setError(err.message || "Cleanup failed.");
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="cleanup-page">
      <Panel title="Super Admin data cleanup">
        <div className="danger-zone">
          <Trash2 size={24} />
          <div>
            <strong>Permanent delete action</strong>
            <span>Use this only when you intentionally want to clear payments or students for one school. This cannot be undone.</span>
          </div>
        </div>
        <form className="form-stack" onSubmit={requestCleanup}>
          <label>School
            <select required value={schoolId} onChange={(event) => {
              setSchoolId(event.target.value);
              setMessage("");
              setError("");
            }}>
              <option value="">Select school</option>
              {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
            </select>
          </label>
          <div className="cleanup-mode-grid">
            <label className="cleanup-option">
              <input type="radio" name="cleanupMode" value="payments" checked={cleanupMode === "payments"} onChange={() => {
                setCleanupMode("payments");
                setConfirmText("");
              }} />
              <span><strong>Delete payments only</strong><small>Students remain, all payment records for this school are removed.</small></span>
            </label>
            <label className="cleanup-option">
              <input type="radio" name="cleanupMode" value="all" checked={cleanupMode === "all"} onChange={() => {
                setCleanupMode("all");
                setConfirmText("");
              }} />
              <span><strong>Delete students + payments</strong><small>Payment records are removed first, then all students for this school.</small></span>
            </label>
          </div>
          <label>Confirmation
            <input
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
              placeholder={`Type ${requiredConfirm}`}
            />
          </label>
          {error && <p className="error">{error}</p>}
          {message && <p className="success">{message}</p>}
          <button type="submit" className="action-button danger-button cleanup-submit" disabled={!ready || busy}>
            {busy ? <Loader small /> : <Trash2 size={17} />} Delete selected data
          </button>
        </form>
      </Panel>

      {confirmOpen && (
        <ConfirmActionModal
          title="Confirm permanent data cleanup"
          message={`This will permanently delete ${actionLabel} for ${selectedSchool?.name || "the selected school"}. This action cannot be undone. Continue?`}
          confirmLabel="Delete permanently"
          danger
          busy={busy}
          onConfirm={executeCleanup}
          onClose={() => !busy && setConfirmOpen(false)}
        />
      )}
    </section>
  );
}

