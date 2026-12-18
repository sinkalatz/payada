import React, { useEffect, useMemo, useRef, useState } from "react";
import { Building2, Check, Clock, Code2, Copy, Database, Download, FileDown, KeyRound, Lock, LogOut, MessageCircle, Pencil, Plus, RefreshCw, Search, Send, Server, ShieldCheck, SlidersHorizontal, Trash2, Upload } from "lucide-react";
import { addDoc, collection, db, deleteDoc, deleteUserAccountApi, doc, downloadSqliteBackupFile, fetchBulkSmsConfig, fetchMirrorSyncStatus, fetchNeonSchemaInfo, generateExternalMigrationSql, getConfiguredBackendUrl, getCurrentSyncProgress, getInstallStatus, getNeonStatus, initializeNeonTables, onSnapshot, query, revokeAllUserSessionsApi, revokeUserSessionApi, saveBulkSmsConfig, sendBulkSmsMessages, subscribeSyncProgress, switchDatabaseEngine, serverTimestamp, setDoc, testBackendConnection, testInstallConnection, unifiedSignOut, updateAdminAuthConfig, updateDoc } from "../services/dbClient";
import { isFirebaseReady, parseFirebaseConfigSnippet } from "../services/firebase";
import { ListSkeleton, Loader, LoadingOverlay, Modal, Panel, DataTable, SyncProgressCard } from "../components/UiPrimitives";
import { GitUpdateCard } from "../components/GitUpdateManager";
import { formatByteSize, inspectBackupFile, restoreBackupBundle, runDatabaseBackup, runSystemBackup, triggerBlobDownload } from "../services/backup";
import { downloadSchoolYearExcelTemplate, executeSchoolYearExcelMigration, inspectSchoolYearExcelMigration } from "../services/excelMigration";
import { downloadSchoolYearSqlTemplate } from "../services/sqlMigration";
import {
  DEFAULT_BULK_SMS_TEMPLATE,
  DEFAULT_SESSION_POLICY,
  DEFAULT_WHATSAPP_TEMPLATE,
  buildSchoolFeeIndexes,
  currentYear,
  isActiveStudent,
  schoolRoleOptions,
  superRoleOptions,
  currentAcademicYear,
  normalizeSessionPolicy,
  resolveStudentFeeBreakdown,
  tokenDeadline,
  parseTimestampMs,
  formatCountdown,
  makeAccessToken,
  capitalizeEach,
  normalizeWhatsAppNumber,
  buildTokenMessage,
  buildWhatsAppUrl,
  validateLogoFile,
  logoFileToDataUrl,
  roleLabel,
  friendlyUploadError,
  recordActivity,
  useCollection,
  useScoped,
  yearOptions,
  safeImageUrl,
  money,
  reportStatusClassName,
} from "../utils/appHelpers";

export function RegisterSchoolForm({ profile, onDone, onCancel }) {
  const [school, setSchool] = useState({ name: "", address: "", region: "", district: "", phone: "", email: "" });
  const [logoFile, setLogoFile] = useState(null);
  const [schoolSaveError, setSchoolSaveError] = useState("");
  const [savingSchool, setSavingSchool] = useState(false);
  const [savedNotice, setSavedNotice] = useState("");

  async function saveSchool(event) {
    event.preventDefault();
    setSchoolSaveError("");
    setSavedNotice("");
    const logoError = validateLogoFile(logoFile);
    if (logoError) {
      setSchoolSaveError(logoError);
      return;
    }
    setSavingSchool(true);
    try {
      const logoURL = logoFile ? await logoFileToDataUrl(logoFile) : "";
      const docRef = await addDoc(collection(db, "schools"), { ...school, logoURL, createdAt: serverTimestamp() });
      recordActivity({
        action: "schools.created",
        actor: profile,
        schoolId: docRef.id,
        entity: "schools",
        entityId: docRef.id,
        details: { name: school.name, address: school.address, region: school.region, district: school.district, phone: school.phone, email: school.email, logoUploaded: Boolean(logoURL) },
      });
      setSchool({ name: "", address: "", region: "", district: "", phone: "", email: "" });
      setLogoFile(null);
      setSavedNotice(`Registered "${school.name}" successfully.`);
      onDone?.(docRef.id);
    } catch (err) {
      setSchoolSaveError(friendlyUploadError(err));
    } finally {
      setSavingSchool(false);
    }
  }

  return (
    <form onSubmit={saveSchool} className="form-stack">
      <label>School name<input required value={school.name} onChange={(e) => setSchool({ ...school, name: e.target.value })} /></label>
      <label>Address<input value={school.address} onChange={(e) => setSchool({ ...school, address: e.target.value })} /></label>
      <label>Region<input value={school.region} onChange={(e) => setSchool({ ...school, region: capitalizeEach(e.target.value) })} /></label>
      <label>District<input value={school.district} onChange={(e) => setSchool({ ...school, district: capitalizeEach(e.target.value) })} /></label>
      <label>Phone<input value={school.phone} onChange={(e) => setSchool({ ...school, phone: e.target.value })} /></label>
      <label>Email<input type="email" value={school.email} onChange={(e) => setSchool({ ...school, email: e.target.value })} /></label>
      <label>Logo<input type="file" accept="image/*" onChange={(e) => {
        const file = e.target.files?.[0] || null;
        setLogoFile(file);
        setSchoolSaveError(validateLogoFile(file));
      }} /></label>
      {logoFile && <div className="logo-upload-preview"><span>{logoFile.name}</span><small>{Math.ceil(logoFile.size / 1024)} KB selected</small></div>}
      {schoolSaveError && <p className="error">{schoolSaveError}</p>}
      {savedNotice && <p className="success">{savedNotice}</p>}
      <div className="row-actions">
        <button className="primary" disabled={savingSchool || Boolean(schoolSaveError)}>{savingSchool ? <Loader small /> : <Building2 size={17} />} Save school</button>
        {onCancel && <button type="button" className="action-button secondary-button" onClick={onCancel} disabled={savingSchool}>Cancel</button>}
      </div>
    </form>
  );
}

export function RegisterSchoolModal({ profile, onClose }) {
  return (
    <Modal title="Register school" onClose={onClose}>
      <RegisterSchoolForm profile={profile} onDone={onClose} onCancel={onClose} />
    </Modal>
  );
}

export function EditSchoolModal({ schoolItem, isSuper, profile, onClose }) {
  const [editingSchool, setEditingSchool] = useState(() => ({ ...schoolItem }));
  const [editingSchoolLogo, setEditingSchoolLogo] = useState(null);
  const [schoolEditError, setSchoolEditError] = useState("");
  const [savingSchoolDetails, setSavingSchoolDetails] = useState(false);

  async function saveSchoolDetails(event) {
    event.preventDefault();
    setSchoolEditError("");
    const logoError = validateLogoFile(editingSchoolLogo);
    if (logoError) {
      setSchoolEditError(logoError);
      return;
    }
    setSavingSchoolDetails(true);
    const update = {
      address: editingSchool.address ?? "",
      region: editingSchool.region ?? "",
      district: editingSchool.district ?? "",
      phone: editingSchool.phone ?? "",
      email: editingSchool.email ?? "",
      updatedAt: serverTimestamp(),
    };
    if (isSuper) update.name = editingSchool.name ?? "";

    try {
      if (editingSchoolLogo) {
        update.logoURL = await logoFileToDataUrl(editingSchoolLogo);
      }
      await updateDoc(doc(db, "schools", editingSchool.id), update);
      recordActivity({
        action: "schools.updated",
        actor: profile,
        schoolId: editingSchool.id,
        entity: "schools",
        entityId: editingSchool.id,
        details: { editedName: Boolean(isSuper), address: update.address, region: update.region, district: update.district, phone: update.phone, email: update.email, logoUpdated: Boolean(update.logoURL) },
      });
      onClose();
    } catch (err) {
      setSchoolEditError(friendlyUploadError(err));
    } finally {
      setSavingSchoolDetails(false);
    }
  }

  return (
    <Modal title="Edit school details" onClose={onClose}>
      <form onSubmit={saveSchoolDetails} className="form-stack">
        {safeImageUrl(editingSchool.logoURL) && (
          <div className="logo-upload-preview logo-current-preview">
            <img src={safeImageUrl(editingSchool.logoURL)} alt="" />
            <div><span>Current logo</span><small>Saved on this school</small></div>
          </div>
        )}
        <label>School name<input required disabled={!isSuper} className={!isSuper ? "muted-input" : ""} value={editingSchool.name || ""} onChange={(e) => setEditingSchool({ ...editingSchool, name: e.target.value })} /></label>
        <label>Address<input value={editingSchool.address || ""} onChange={(e) => setEditingSchool({ ...editingSchool, address: e.target.value })} /></label>
        <label>Region<input value={editingSchool.region || ""} onChange={(e) => setEditingSchool({ ...editingSchool, region: capitalizeEach(e.target.value) })} /></label>
        <label>District<input value={editingSchool.district || ""} onChange={(e) => setEditingSchool({ ...editingSchool, district: capitalizeEach(e.target.value) })} /></label>
        <label>Phone<input value={editingSchool.phone || ""} onChange={(e) => setEditingSchool({ ...editingSchool, phone: e.target.value })} /></label>
        <label>Email<input type="email" value={editingSchool.email || ""} onChange={(e) => setEditingSchool({ ...editingSchool, email: e.target.value })} /></label>
        <label>Logo<input type="file" accept="image/*" onChange={(e) => {
          const file = e.target.files?.[0] || null;
          setEditingSchoolLogo(file);
          setSchoolEditError(validateLogoFile(file));
        }} /></label>
        {editingSchoolLogo && <div className="logo-upload-preview"><span>{editingSchoolLogo.name}</span><small>{Math.ceil(editingSchoolLogo.size / 1024)} KB selected</small></div>}
        {schoolEditError && <p className="error">{schoolEditError}</p>}
        <button className="primary" disabled={savingSchoolDetails || Boolean(schoolEditError)}>{savingSchoolDetails ? <Loader small /> : "Save changes"}</button>
      </form>
    </Modal>
  );
}

export function WhatsappSettingsPanel({ profile, settings, externalError }) {
  const [draft, setDraft] = useState(settings);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  async function saveWhatsappSettings(event) {
    event.preventDefault();
    setSaved("");
    setError("");
    setSaving(true);
    try {
      await setDoc(doc(db, "systemSettings", "whatsapp"), {
        enabled: Boolean(draft.enabled),
        countryCode: normalizeWhatsAppNumber(draft.countryCode, "255"),
        template: draft.template.trim() || DEFAULT_WHATSAPP_TEMPLATE,
        updatedBy: profile.uid,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      recordActivity({
        action: "whatsapp_settings.updated",
        actor: profile,
        entity: "systemSettings",
        entityId: "whatsapp",
        details: { enabled: Boolean(draft.enabled), countryCode: draft.countryCode },
      });
      setSaved("WhatsApp settings saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel title="WhatsApp token settings" className="full-span">
      <form onSubmit={saveWhatsappSettings} className="form-stack">
        <label className="checkbox-line">
          <input
            type="checkbox"
            checked={Boolean(draft.enabled)}
            onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
          />
          Enable free WhatsApp send links
        </label>
        <label>Default country code
          <input
            required
            inputMode="numeric"
            value={draft.countryCode}
            onChange={(e) => setDraft({ ...draft, countryCode: e.target.value })}
          />
        </label>
        <label>Token message template
          <textarea
            required
            rows={3}
            value={draft.template}
            onChange={(e) => setDraft({ ...draft, template: e.target.value })}
          />
        </label>
        <p className="notice">Free mode opens WhatsApp with the token message already written. It does not use Cloud API, Blaze, or paid services.</p>
        {saved && <p className="success">{saved}</p>}
        {(error || externalError) && <p className="error">{error || externalError}</p>}
        <button className="primary" disabled={saving}>{saving ? <Loader small /> : "Save WhatsApp settings"}</button>
      </form>
    </Panel>
  );
}

const SAMPLE_BULK_SMS_CODE = `// Node 18+ (global fetch)
import { randomUUID } from "node:crypto";

const res = await fetch("https://bulksms.oasistech.co.tz/v1/sms", {
  method: "POST",
  headers: {
    "Authorization": "Bearer YOUR_API_KEY",
    "Content-Type": "application/json",
    "Idempotency-Key": randomUUID(),   // new per message; reuse it only to retry this same message
  },
  body: JSON.stringify({
    // Multiple numbers — or personalize per recipient:
    //   to: [{ number: "2557...", params: { name: "Amina" } }], message: "Habari {name}"
    to: ["255712345678", "255713000111"],
    sender: "YOUR_SENDER_ID",
    message: "Hello from BulkSMS",
  }),
});
console.log(await res.json());`;

function parseBulkSmsSnippet(rawCode = "") {
  const code = String(rawCode || "");
  if (!code.trim()) {
    return { found: false, errors: ["Bandika code za Bulk SMS kwanza."], parsed: {} };
  }
  const urlMatch = code.match(/fetch\s*\(\s*["'`](https?:\/\/[^"'`]+)["'`]/i) || code.match(/(https:\/\/[^\s"'`)]+)/i);
  const authMatch = code.match(/["']?Authorization["']?\s*:\s*["'`](?:Bearer\s+)?([^"'`]+)["'`]/i);
  const senderMatch = code.match(/["']?sender["']?\s*:\s*["'`]([^"'`]+)["'`]/i);
  const messageMatch = code.match(/["']?message["']?\s*:\s*["'`]([^"'`]*)["'`]/i);
  const hasIdempotency = /Idempotency-Key/i.test(code);

  const parsed = {
    endpointUrl: urlMatch ? urlMatch[1].trim() : "",
    apiKey: authMatch ? authMatch[1].trim() : "",
    senderId: senderMatch ? senderMatch[1].trim() : "",
    sampleMessage: messageMatch ? messageMatch[1].trim() : "",
    useIdempotencyKey: hasIdempotency,
  };
  return {
    found: Boolean(parsed.endpointUrl || parsed.apiKey || parsed.senderId || parsed.sampleMessage),
    parsed,
  };
}

function buildBulkSmsDebtorMessage(template, debtor) {
  const tpl = String(template || DEFAULT_BULK_SMS_TEMPLATE);
  return tpl
    .replaceAll("{student_name}", debtor.fullName || "")
    .replaceAll("{fee_breakdown}", debtor.feeBreakdownText || "")
    .replaceAll("{total_amount}", debtor.totalOweFormatted || "TZS 0")
    .replaceAll("{class_name}", debtor.className || "")
    .replaceAll("{school_name}", debtor.schoolName || "");
}

export function BulkSmsPanel({
  profile,
  schools = [],
  schoolId = "",
  activeYear = currentAcademicYear(),
  availableYears = [],
}) {
  const [selectedSchoolId, setSelectedSchoolId] = useState(() => schoolId || schools[0]?.id || "");
  const [selectedYear, setSelectedYear] = useState(() => activeYear || currentAcademicYear());
  const [selectedClassId, setSelectedClassId] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyValidPhone, setOnlyValidPhone] = useState(true);

  const [codeInput, setCodeInput] = useState(SAMPLE_BULK_SMS_CODE);
  const [endpointUrl, setEndpointUrl] = useState("https://bulksms.oasistech.co.tz/v1/sms");
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [hasSavedApiKey, setHasSavedApiKey] = useState(false);
  const [savedApiKeyMasked, setSavedApiKeyMasked] = useState("");
  const [senderId, setSenderId] = useState("");
  const [useIdempotencyKey, setUseIdempotencyKey] = useState(true);
  const [messageTemplate, setMessageTemplate] = useState(DEFAULT_BULK_SMS_TEMPLATE);
  const [parsedCodeInfo, setParsedCodeInfo] = useState(null);

  const [loadingConfig, setLoadingConfig] = useState(true);
  const [savingConfig, setSavingConfig] = useState(false);
  const [configNotice, setConfigNotice] = useState("");
  const [configError, setConfigError] = useState("");

  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [sendingSms, setSendingSms] = useState(false);
  const [sendResult, setSendResult] = useState(null);
  const [sendError, setSendError] = useState("");

  useEffect(() => {
    if (!selectedSchoolId && (schoolId || schools[0]?.id)) {
      setSelectedSchoolId(schoolId || schools[0]?.id || "");
    }
  }, [schoolId, schools, selectedSchoolId]);

  useEffect(() => {
    let active = true;
    setLoadingConfig(true);
    fetchBulkSmsConfig()
      .then((res) => {
        if (!active || !res?.config) return;
        const c = res.config;
        if (c.endpointUrl) setEndpointUrl(c.endpointUrl);
        if (c.senderId) setSenderId(c.senderId);
        if (c.messageTemplate) setMessageTemplate(c.messageTemplate);
        setUseIdempotencyKey(c.useIdempotencyKey !== false);
        setHasSavedApiKey(Boolean(c.hasApiKey));
        setSavedApiKeyMasked(c.apiKeyMasked || "");
      })
      .catch((err) => {
        if (active) setConfigError(err?.message || "Imeshindikana kupakia mipangilio ya Bulk SMS.");
      })
      .finally(() => {
        if (active) setLoadingConfig(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const scopedSchool = useMemo(
    () => schools.find((s) => s.id === selectedSchoolId) || null,
    [schools, selectedSchoolId],
  );
  const yearChoices = useMemo(() => {
    const merged = new Set([
      ...yearOptions(scopedSchool?.academicYears || []),
      ...availableYears,
      Number(selectedYear || currentAcademicYear()),
    ]);
    return [...merged].filter((y) => Number.isFinite(Number(y))).sort((a, b) => a - b);
  }, [scopedSchool, availableYears, selectedYear]);

  const { items: classes, loading: classesLoading } = useScoped("classes", selectedSchoolId, selectedYear, "name");
  const { items: feeNames } = useScoped("feeNames", selectedSchoolId, selectedYear, "name");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", selectedSchoolId, selectedYear, "name");
  const { items: students, loading: studentsLoading } = useScoped("students", selectedSchoolId, selectedYear, "fullName");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", selectedSchoolId, selectedYear, "paidAt");

  const debtors = useMemo(() => {
    if (!selectedSchoolId) return [];
    const indexes = buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames);
    const schoolName = scopedSchool?.name || "";
    const out = [];

    for (const student of students) {
      if (!isActiveStudent(student)) continue;
      const breakdown = resolveStudentFeeBreakdown(indexes, student);
      const owedFees = [];
      let totalOwe = 0;

      for (const fee of breakdown.fees) {
        const expected = Number(fee.amount || 0);
        if (expected <= 0) continue;
        const paid = Number(indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0);
        const owe = Math.max(expected - paid, 0);
        if (owe > 0) {
          totalOwe += owe;
          owedFees.push({
            id: fee.id,
            name: fee.feeName || fee.name || "Fee",
            expected,
            paid,
            owe,
            oweFormatted: money.format(owe),
          });
        }
      }

      if (totalOwe <= 0 || owedFees.length === 0) continue;

      const normalizedPhone = normalizeWhatsAppNumber(student.phone || "", "255");
      const hasValidPhone = normalizedPhone.length >= 9 && normalizedPhone.length <= 15;
      const className =
        indexes.classById.get(student.classId)?.name ||
        student.className ||
        "-";
      const feeBreakdownText = owedFees
        .map((item) => `${item.name} (${item.oweFormatted})`)
        .join(", ");
      const totalOweFormatted = money.format(totalOwe);

      out.push({
        id: student.id,
        fullName: String(student.fullName || "").trim(),
        guardianName: String(student.guardianName || "").trim(),
        rawPhone: String(student.phone || "").trim(),
        normalizedPhone,
        hasValidPhone,
        classId: student.classId || "",
        className,
        schoolName,
        owedFees,
        feeBreakdownText,
        totalOwe,
        totalOweFormatted,
      });
    }

    return out.sort((a, b) => b.totalOwe - a.totalOwe || a.fullName.localeCompare(b.fullName));
  }, [classes, feeNames, feeTypes, payments, scopedSchool?.name, selectedSchoolId, students]);

  const filteredDebtors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return debtors.filter((d) => {
      if (selectedClassId && d.classId !== selectedClassId) return false;
      if (onlyValidPhone && !d.hasValidPhone) return false;
      if (q) {
        const hay = `${d.fullName} ${d.guardianName} ${d.rawPhone} ${d.normalizedPhone} ${d.className} ${d.feeBreakdownText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [debtors, onlyValidPhone, searchQuery, selectedClassId]);

  const selectableFilteredIds = useMemo(
    () => filteredDebtors.filter((d) => d.hasValidPhone).map((d) => d.id),
    [filteredDebtors],
  );

  const selectedValidDebtors = useMemo(
    () => debtors.filter((d) => d.hasValidPhone && selectedIds.has(d.id)),
    [debtors, selectedIds],
  );

  const allFilteredSelected =
    selectableFilteredIds.length > 0 &&
    selectableFilteredIds.every((id) => selectedIds.has(id));

  const debtorsLoading = classesLoading || feeTypesLoading || studentsLoading || paymentsLoading;

  function applyParsedCode(rawText, { notify = true } = {}) {
    setConfigError("");
    const res = parseBulkSmsSnippet(rawText);
    if (!res.found) {
      if (notify) setConfigError("Hatukuweza kutambua URL, Authorization, au Sender ID kwenye code uliyoweka.");
      return;
    }
    const { parsed } = res;
    if (parsed.endpointUrl) setEndpointUrl(parsed.endpointUrl);
    if (parsed.apiKey && parsed.apiKey !== "YOUR_API_KEY") {
      setApiKeyInput(parsed.apiKey);
    }
    if (parsed.senderId && parsed.senderId !== "YOUR_SENDER_ID") {
      setSenderId(parsed.senderId);
    }
    setUseIdempotencyKey(parsed.useIdempotencyKey);
    setParsedCodeInfo(parsed);
    if (notify) {
      setConfigNotice("Code imechanganuliwa na taarifa muhimu zimepangwa kwenye vyumba hapa chini. Hakikisha API Key na Sender ID halisi kabla ya kuhifadhi.");
    }
  }

  async function handleSaveConfig(event) {
    event.preventDefault();
    setConfigError("");
    setConfigNotice("");
    setSavingConfig(true);
    try {
      const res = await saveBulkSmsConfig({
        endpointUrl: endpointUrl.trim(),
        apiKey: apiKeyInput.trim() || (hasSavedApiKey ? savedApiKeyMasked : ""),
        senderId: senderId.trim(),
        messageTemplate: messageTemplate.trim() || DEFAULT_BULK_SMS_TEMPLATE,
        useIdempotencyKey,
      });
      if (res?.config) {
        setEndpointUrl(res.config.endpointUrl);
        setSenderId(res.config.senderId);
        setMessageTemplate(res.config.messageTemplate || DEFAULT_BULK_SMS_TEMPLATE);
        setUseIdempotencyKey(res.config.useIdempotencyKey !== false);
        setHasSavedApiKey(Boolean(res.config.hasApiKey));
        setSavedApiKeyMasked(res.config.apiKeyMasked || "");
        setApiKeyInput("");
      }
      recordActivity({
        action: "bulksms.config_updated",
        actor: profile,
        entity: "systemSettings",
        entityId: "bulkSms",
        details: { endpointUrl: endpointUrl.trim(), senderId: senderId.trim() },
      });
      setConfigNotice("Mipangilio ya Bulk SMS imehifadhiwa kwa usalama kwenye seva.");
    } catch (err) {
      setConfigError(err?.message || "Imeshindikana kuhifadhi mipangilio ya Bulk SMS.");
    } finally {
      setSavingConfig(false);
    }
  }

  function toggleOne(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllFiltered(checked) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of selectableFilteredIds) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function handleSendBulkSms() {
    setSendError("");
    setSendResult(null);
    if (selectedValidDebtors.length === 0) {
      setSendError("Tiki walau mwanafunzi mmoja mwenye deni na namba sahihi ya simu kabla ya kutuma.");
      return;
    }
    if (!hasSavedApiKey && !apiKeyInput.trim()) {
      setSendError("Hifadhi API Key na Sender ID halisi za Bulk SMS kwanza hapo juu.");
      return;
    }
    setSendingSms(true);
    try {
      const recipients = selectedValidDebtors.map((d) => ({
        studentId: d.id,
        studentName: d.fullName,
        phone: d.normalizedPhone,
        message: buildBulkSmsDebtorMessage(messageTemplate, d),
      }));
      const res = await sendBulkSmsMessages({ recipients });
      setSendResult(res);
      recordActivity({
        action: "bulksms.sent",
        actor: profile,
        schoolId: selectedSchoolId || null,
        entity: "students",
        details: { total: res?.total || recipients.length, sentCount: res?.sentCount || 0, failedCount: res?.failedCount || 0 },
      });
    } catch (err) {
      setSendError(err?.message || "Imeshindikana kutuma Bulk SMS.");
    } finally {
      setSendingSms(false);
    }
  }

  return (
    <>
      <Panel title="Mipangilio ya Code ya Bulk SMS (Super Admin Pekee)" className="full-span" style={{ position: "relative" }}>
        <LoadingOverlay active={savingConfig} label="Inahifadhi mipangilio ya Bulk SMS..." sublabel="API Key inahifadhiwa kwa usalama upande wa seva" />
        <div className="form-stack">
          <p className="notice" style={{ margin: 0 }}>
            Bandika code yako ya Bulk SMS hapa chini (mfano OasisTech API) ili mfumo uchambue sehemu muhimu kiotomatiki kwenye vyumba vyake.
            <strong> Ujumbe wa chaguomsingi unaotumwa kwa wazazi/walezi ni wa Kiingereza</strong>, na taarifa za mwanafunzi, namba ya simu, aina ya ada, na jumla ya deni zinatoka moja kwa moja kwenye mfumo bila kubadilishwa.
          </p>

          <div className="form-stack" style={{ padding: 14, borderRadius: 10, border: "1px solid var(--line)", background: "var(--surface-soft)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <strong style={{ fontSize: 13.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
                <Code2 size={16} /> Chumba cha Kubandika Code ya Bulk SMS (Sample Code)
              </strong>
              <div className="row-actions" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="action-button secondary-button compact-button"
                  onClick={() => {
                    setCodeInput(SAMPLE_BULK_SMS_CODE);
                    applyParsedCode(SAMPLE_BULK_SMS_CODE);
                  }}
                >
                  Weka Mfano wa Code
                </button>
                <button
                  type="button"
                  className="action-button primary compact-button"
                  onClick={() => applyParsedCode(codeInput)}
                >
                  Changanua Code Kwenye Vyumba
                </button>
              </div>
            </div>
            <textarea
              rows={9}
              style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12.5 }}
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              onPaste={(e) => {
                const pasted = e.clipboardData?.getData("text");
                if (pasted) {
                  setTimeout(() => applyParsedCode(pasted, { notify: true }), 10);
                }
              }}
              placeholder="Bandika code ya fetch('https://bulksms...') hapa..."
            />
            {parsedCodeInfo && (
              <div className="row-actions" style={{ flexWrap: "wrap", gap: 8, fontSize: 12 }}>
                <span className="status-pill status-approved">URL: {parsedCodeInfo.endpointUrl || "Haijapatikana"}</span>
                <span className="status-pill status-approved">Sender ID: {parsedCodeInfo.senderId || "Haijawekwa"}</span>
                <span className="status-pill status-approved">
                  Idempotency-Key: {parsedCodeInfo.useIdempotencyKey ? "Imewashwa (randomUUID)" : "Imezimwa"}
                </span>
                {parsedCodeInfo.sampleMessage && (
                  <span className="status-pill status-pending_token">Ujumbe wa mfano kwenye code: &ldquo;{parsedCodeInfo.sampleMessage}&rdquo;</span>
                )}
              </div>
            )}
          </div>

          <form onSubmit={handleSaveConfig} className="form-stack">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 12 }}>
              <label style={{ padding: 12, borderRadius: 10, border: "1px solid var(--line)", background: "#fff" }}>
                Chumba 1: Anwani ya API (Endpoint URL - HTTPS)
                <input
                  type="url"
                  required
                  value={endpointUrl}
                  onChange={(e) => setEndpointUrl(e.target.value)}
                  placeholder="https://bulksms.oasistech.co.tz/v1/sms"
                  disabled={loadingConfig || savingConfig}
                />
                <small style={{ color: "var(--muted)" }}>URL inayotumika kutuma maombi ya POST SMS.</small>
              </label>

              <label style={{ padding: 12, borderRadius: 10, border: "1px solid var(--line)", background: "#fff" }}>
                Chumba 2: API Key (Authorization Bearer)
                <input
                  type="password"
                  value={apiKeyInput}
                  onChange={(e) => setApiKeyInput(e.target.value)}
                  placeholder={hasSavedApiKey ? `Imehifadhiwa (${savedApiKeyMasked}) — andika kubadilisha` : "Weka API Key halisi ya Bulk SMS"}
                  disabled={loadingConfig || savingConfig}
                />
                <small style={{ color: hasSavedApiKey ? "var(--success)" : "var(--muted)" }}>
                  {hasSavedApiKey
                    ? `API Key imehifadhiwa salama (${savedApiKeyMasked}).`
                    : "Badilisha YOUR_API_KEY kwa ufunguo wako halisi."}
                </small>
              </label>

              <label style={{ padding: 12, borderRadius: 10, border: "1px solid var(--line)", background: "#fff" }}>
                Chumba 3: Jina la Mtumaji (Sender ID)
                <input
                  required
                  maxLength={32}
                  value={senderId}
                  onChange={(e) => setSenderId(e.target.value)}
                  placeholder="Mfano: SCHOOLFEES au Jina la Shule"
                  disabled={loadingConfig || savingConfig}
                />
                <small style={{ color: "var(--muted)" }}>Jina litakaloonekana kwenye simu ya mzazi/mlezi.</small>
              </label>

              <div style={{ padding: 12, borderRadius: 10, border: "1px solid var(--line)", background: "#fff", display: "grid", gap: 6, alignContent: "start" }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-secondary)" }}>Chumba 4: Usalama wa Kutuma Mara Moja</span>
                <label className="checkbox-line" style={{ fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={useIdempotencyKey}
                    onChange={(e) => setUseIdempotencyKey(e.target.checked)}
                    disabled={loadingConfig || savingConfig}
                  />
                  <span>Tumia Idempotency-Key (randomUUID kwa kila SMS)</span>
                </label>
                <small style={{ color: "var(--muted)" }}>Huzuia ujumbe mmoja kutumwa mara mbili kimakosa.</small>
              </div>
            </div>

            <div style={{ padding: 14, borderRadius: 10, border: "1px solid var(--primary-border)", background: "var(--surface-soft)", display: "grid", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <strong style={{ fontSize: 13.5 }}>Chumba 5: Sehemu ya Kurekebisha Ujumbe (Message Template — Kiingereza)</strong>
                <button
                  type="button"
                  className="action-button secondary-button compact-button"
                  onClick={() => setMessageTemplate(DEFAULT_BULK_SMS_TEMPLATE)}
                >
                  Rudisha Ujumbe wa Chaguomsingi
                </button>
              </div>
              <textarea
                required
                rows={3}
                value={messageTemplate}
                onChange={(e) => setMessageTemplate(e.target.value)}
                disabled={loadingConfig || savingConfig}
              />
              <small style={{ color: "var(--muted-strong)" }}>
                Alama zinazojijaza moja kwa moja kutoka kwenye mfumo (<strong>hazibadilishwi kwa mwanafunzi</strong>):{" "}
                <code>{"{student_name}"}</code> (Jina la mwanafunzi),{" "}
                <code>{"{fee_breakdown}"}</code> (Aina za ada na kiasi),{" "}
                <code>{"{total_amount}"}</code> (Jumla ya deni),{" "}
                <code>{"{class_name}"}</code> (Darasa),{" "}
                <code>{"{school_name}"}</code> (Shule).
              </small>
            </div>

            {configError && <p className="error">{configError}</p>}
            {configNotice && <p className="success">{configNotice}</p>}

            <div className="row-actions">
              <button type="submit" className="primary" disabled={loadingConfig || savingConfig}>
                {savingConfig ? <Loader small /> : <Check size={16} />}
                {savingConfig ? "Inahifadhi..." : "Hifadhi Mipangilio ya Bulk SMS"}
              </button>
            </div>
          </form>
        </div>
      </Panel>

      <Panel
        title={`Orodha ya Wadaiwa wa Ada (${filteredDebtors.length} wanafunzi)`}
        className="full-span"
        style={{ position: "relative" }}
        actions={(
          <div className="row-actions" style={{ gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="action-button secondary-button compact-button"
              disabled={selectableFilteredIds.length === 0 || sendingSms}
              onClick={() => toggleAllFiltered(!allFilteredSelected)}
            >
              {allFilteredSelected ? "Ondoa Tiki Zote" : `Chagua Wote Wenye Namba (${selectableFilteredIds.length})`}
            </button>
            <button
              type="button"
              className="primary"
              disabled={sendingSms || selectedValidDebtors.length === 0}
              onClick={handleSendBulkSms}
            >
              {sendingSms ? <Loader small /> : <Send size={16} />}
              {sendingSms
                ? "Inatuma SMS..."
                : `Tuma Bulk SMS Kwa Walioteuliwa (${selectedValidDebtors.length})`}
            </button>
          </div>
        )}
      >
        <LoadingOverlay active={sendingSms} label="Inatuma ujumbe wa madeni (Bulk SMS)..." sublabel={`Inatuma kwa wazazi/walezi ${selectedValidDebtors.length}`} />
        <div className="form-stack">
          <p className="notice" style={{ margin: 0 }}>
            <strong>Taarifa za kufetch (Jina la mwanafunzi, namba ya simu, aina ya ada, na kiasi cha deni) zimefungwa (Read-Only)</strong> ili zisiweze kubadilishwa. Tiki wanafunzi wenye namba za simu pekee unaotaka kuwatumia ujumbe.
          </p>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
            <label>
              Chagua Shule
              <select
                value={selectedSchoolId}
                onChange={(e) => {
                  setSelectedSchoolId(e.target.value);
                  setSelectedClassId("");
                  setSelectedIds(new Set());
                }}
              >
                <option value="">-- Chagua shule --</option>
                {schools.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </label>

            <label>
              Mwaka wa Masomo
              <select
                value={selectedYear}
                onChange={(e) => {
                  setSelectedYear(Number(e.target.value));
                  setSelectedClassId("");
                  setSelectedIds(new Set());
                }}
              >
                {yearChoices.map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </label>

            <label>
              Chuja kwa Darasa
              <select value={selectedClassId} onChange={(e) => setSelectedClassId(e.target.value)}>
                <option value="">Madarasa Yote</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>

            <label>
              Tafuta Mwanafunzi au Simu
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Andika jina au namba..."
              />
            </label>
          </div>

          <label className="checkbox-line" style={{ margin: 0 }}>
            <input
              type="checkbox"
              checked={onlyValidPhone}
              onChange={(e) => setOnlyValidPhone(e.target.checked)}
            />
            <span>Onyesha wadaiwa wenye namba za simu pekee (Jumla yenye namba: {debtors.filter((d) => d.hasValidPhone).length} / {debtors.length})</span>
          </label>

          {sendError && <p className="error">{sendError}</p>}
          {sendResult && (
            <div className="success" style={{ display: "grid", gap: 6 }}>
              <strong>
                Matokeo ya Kutuma SMS: Zimetumwa {sendResult.sentCount} kati ya {sendResult.total}
                {sendResult.failedCount > 0 ? ` (Zilizoshindikana: ${sendResult.failedCount})` : " (Zote zimetumwa!)"}
              </strong>
              {Array.isArray(sendResult.results) && sendResult.results.some((r) => !r.ok) && (
                <div style={{ fontSize: 12, color: "var(--danger)" }}>
                  {sendResult.results
                    .filter((r) => !r.ok)
                    .slice(0, 8)
                    .map((r, i) => (
                      <div key={i}>• {r.studentName} ({r.phone}): {r.error || `HTTP ${r.status}`}</div>
                    ))}
                </div>
              )}
            </div>
          )}

          {!selectedSchoolId ? (
            <p className="empty-inline">Chagua shule hapo juu ili kuona orodha ya wanafunzi wanaodaiwa ada.</p>
          ) : (
            <DataTable
              loading={debtorsLoading && debtors.length === 0}
              loadingText="Inapakia taarifa za madeni ya wanafunzi..."
              emptyText={
                onlyValidPhone
                  ? "Hakuna mdaiwa mwenye namba ya simu kwa vichujio ulivyochagua."
                  : "Hakuna mwanafunzi anayedaiwa ada kwa shule na mwaka huu."
              }
              columns={[
                "Tiki",
                "Mwanafunzi & Darasa (Read-Only)",
                "Namba ya Simu (Read-Only)",
                "Aina ya Ada & Kiasi (Read-Only)",
                "Jumla ya Deni (Read-Only)",
                "Mfano wa Ujumbe Utakaotumwa (Kiingereza)",
              ]}
              items={filteredDebtors}
              renderRow={(debtor) => {
                const checked = debtor.hasValidPhone && selectedIds.has(debtor.id);
                const previewText = buildBulkSmsDebtorMessage(messageTemplate, debtor);
                return [
                  <input
                    type="checkbox"
                    aria-label={`Chagua ${debtor.fullName}`}
                    disabled={!debtor.hasValidPhone || sendingSms}
                    checked={checked}
                    onChange={() => toggleOne(debtor.id)}
                    style={{ width: 18, height: 18, minHeight: 18, cursor: debtor.hasValidPhone ? "pointer" : "not-allowed" }}
                  />,
                  <div>
                    <input
                      type="text"
                      readOnly
                      value={debtor.fullName}
                      aria-label="Jina la mwanafunzi (halibadiliki)"
                      style={{ fontWeight: 700, background: "var(--surface-soft)", minHeight: 32, padding: "4px 8px" }}
                    />
                    <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                      Darasa: {debtor.className} {debtor.guardianName ? `• Mlezi: ${debtor.guardianName}` : ""}
                    </div>
                  </div>,
                  debtor.hasValidPhone ? (
                    <input
                      type="text"
                      readOnly
                      value={debtor.normalizedPhone}
                      aria-label="Namba ya simu (haibadiliki)"
                      style={{ fontFamily: "ui-monospace, monospace", fontWeight: 700, background: "var(--surface-soft)", minHeight: 32, padding: "4px 8px" }}
                    />
                  ) : (
                    <span className="status-pill status-pending_token">Hana namba sahihi</span>
                  ),
                  <div style={{ display: "grid", gap: 4 }}>
                    {debtor.owedFees.map((f) => (
                      <div key={f.id} style={{ fontSize: 12.5, padding: "3px 7px", borderRadius: 6, background: "var(--surface-soft)", border: "1px solid var(--line)" }}>
                        <strong>{f.name}:</strong> {f.oweFormatted}
                      </div>
                    ))}
                  </div>,
                  <strong style={{ color: "var(--danger)", whiteSpace: "nowrap" }}>{debtor.totalOweFormatted}</strong>,
                  <div style={{ fontSize: 12, lineHeight: 1.45, color: "var(--text-secondary)", maxWidth: 360, whiteSpace: "normal" }}>
                    {previewText}
                  </div>,
                ];
              }}
            />
          )}
        </div>
      </Panel>
    </>
  );
}

const SESSION_POLICY_PRESETS = [
  {
    key: "strict",
    label: "Strict Lab / Shared PC",
    description: "5m idle + 3m countdown popup, 1m PC lock/hidden, browser-close re-login",
    values: {
      idleTimeoutMinutes: 5,
      countdownMinutes: 3,
      lockTimeoutMinutes: 1,
      sleepLockGraceSeconds: 15,
      warningSeconds: 180,
      maxSessionHours: 4,
      singleDeviceOnly: true,
      restoreLastPageOnTimeout: true,
      logoutOnSleepDetect: true,
      requireReauthOnBrowserClose: true,
    },
  },
  {
    key: "standard",
    label: "Standard Office (Recommended)",
    description: "15m idle + 3m countdown popup, 2m PC lock/hidden, 12h max lifetime",
    values: {
      ...DEFAULT_SESSION_POLICY,
    },
  },
  {
    key: "extended",
    label: "Extended Workday",
    description: "45m idle + 5m countdown popup, 5m PC lock/hidden, 24h max lifetime",
    values: {
      idleTimeoutMinutes: 45,
      countdownMinutes: 5,
      lockTimeoutMinutes: 5,
      sleepLockGraceSeconds: 45,
      warningSeconds: 300,
      maxSessionHours: 24,
      singleDeviceOnly: false,
      restoreLastPageOnTimeout: true,
      logoutOnSleepDetect: true,
      requireReauthOnBrowserClose: false,
    },
  },
];

function formatSessionTimestamp(value) {
  const ms = parseTimestampMs(value);
  if (!ms) return "-";
  return new Date(ms).toLocaleString();
}

function formatEndReasonLabel(reason) {
  const clean = String(reason || "").trim();
  if (!clean) return "-";
  if (clean === "manual") return "Manual sign out";
  if (clean === "idle_timeout") return "Idle timeout";
  if (clean === "pc_locked") return "PC lock / sleep";
  if (clean === "max_session_expired") return "Max session limit";
  if (clean === "admin_revoked") return "Ended by Super Admin";
  if (clean === "browser_closed") return "Browser closed";
  if (clean === "session_revoked") return "Signed in elsewhere";
  return clean;
}

export function SessionSettingsPanel({ profile, users = [], usersLoading = false, schoolById }) {
  const [policyDraft, setPolicyDraft] = useState(() => ({ ...DEFAULT_SESSION_POLICY }));
  const [loadingPolicy, setLoadingPolicy] = useState(true);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [policySaved, setPolicySaved] = useState("");
  const [policyError, setPolicyError] = useState("");
  const [revokingId, setRevokingId] = useState("");
  const [revokingAll, setRevokingAll] = useState(false);
  const [sessionMsg, setSessionMsg] = useState("");
  const [sessionErr, setSessionErr] = useState("");

  useEffect(() => {
    const policyRef = doc(db, "systemSettings", "sessionPolicy");
    return onSnapshot(
      policyRef,
      (snap) => {
        if (snap.exists()) {
          setPolicyDraft(normalizeSessionPolicy(snap.data()));
        } else {
          setPolicyDraft({ ...DEFAULT_SESSION_POLICY });
        }
        setLoadingPolicy(false);
      },
      (err) => {
        setPolicyError(err?.message || "Failed to load session policy.");
        setLoadingPolicy(false);
      },
    );
  }, []);

  const currentDocId = profile?.docId || profile?.uid || "";

  const sortedSessionUsers = useMemo(() => {
    return [...users].sort((a, b) => {
      const aActive = Boolean(a.activeSessionId) ? 1 : 0;
      const bActive = Boolean(b.activeSessionId) ? 1 : 0;
      if (aActive !== bActive) return bActive - aActive;
      const aSeen = parseTimestampMs(a.lastSeenAt || a.activeSessionStartedAt || a.lastLoginAt);
      const bSeen = parseTimestampMs(b.lastSeenAt || b.activeSessionStartedAt || b.lastLoginAt);
      return bSeen - aSeen;
    });
  }, [users]);

  const activeSessionCount = useMemo(
    () => sortedSessionUsers.filter((u) => Boolean(u.activeSessionId)).length,
    [sortedSessionUsers],
  );

  async function saveSessionPolicy(event) {
    event.preventDefault();
    setPolicySaved("");
    setPolicyError("");
    const normalized = normalizeSessionPolicy(policyDraft);
    setPolicyDraft(normalized);
    setSavingPolicy(true);
    try {
      await setDoc(
        doc(db, "systemSettings", "sessionPolicy"),
        {
          ...normalized,
          updatedBy: profile?.uid || profile?.docId || "",
          updatedByEmail: profile?.email || "",
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      recordActivity({
        action: "session_policy.updated",
        actor: profile,
        entity: "systemSettings",
        entityId: "sessionPolicy",
        details: normalized,
      });
      setPolicySaved(
        `Session limits saved: ${normalized.idleTimeoutMinutes}m idle + ${
          normalized.countdownMinutes === 0 ? "immediate logout (no countdown popup)" : `${normalized.countdownMinutes}m countdown wait`
        }, ${
          normalized.lockTimeoutMinutes === 0 ? "lock timer off" : `${normalized.lockTimeoutMinutes}m lock/hidden`
        }, ${normalized.maxSessionHours}h max lifetime.`,
      );
    } catch (err) {
      setPolicyError(err?.message || "Failed to save session policy.");
    } finally {
      setSavingPolicy(false);
    }
  }

  async function handleRevokeUser(userItem) {
    if (!userItem?.id || revokingId || revokingAll) return;
    setSessionMsg("");
    setSessionErr("");
    setRevokingId(userItem.id);
    try {
      await revokeUserSessionApi(userItem.id);
      recordActivity({
        action: "session.revoked_by_admin",
        actor: profile,
        schoolId: userItem.schoolId || null,
        entity: "users",
        entityId: userItem.id,
        details: { targetEmail: userItem.email || "" },
      });
      setSessionMsg(`Ended active session for ${userItem.name || userItem.email}. They will resume their last page when signing back in.`);
    } catch (err) {
      setSessionErr(err?.message || "Failed to end user session.");
    } finally {
      setRevokingId("");
    }
  }

  async function handleRevokeAllOthers() {
    if (revokingAll || revokingId) return;
    setSessionMsg("");
    setSessionErr("");
    setRevokingAll(true);
    try {
      const res = await revokeAllUserSessionsApi();
      const count = res?.revokedCount ?? res?.affectedCount ?? 0;
      recordActivity({
        action: "session.revoked_all_by_admin",
        actor: profile,
        entity: "systemSettings",
        entityId: "sessionPolicy",
        details: { revokedCount: count },
      });
      setSessionMsg(
        `Signed out ${count} non-Super Admin account(s). Next sign-in will return them to their last working page.`,
      );
    } catch (err) {
      setSessionErr(err?.message || "Failed to sign out other users.");
    } finally {
      setRevokingAll(false);
    }
  }

  return (
    <>
      <Panel title="Session Limits & PC Lock Policy" className="full-span" style={{ position: "relative" }}>
        <LoadingOverlay active={savingPolicy} label="Applying session policy..." sublabel="Updating security timeouts for all users" />
        <div className="form-stack">
          <p className="notice" style={{ margin: 0 }}>
            Configure automatic sign-out timers for inactivity, PC/screen locking, sleep detection, and maximum session duration.
            When a session expires automatically, users return to their exact last page after signing back in. Manual <strong>Sign out</strong> always starts fresh.
          </p>

          <div className="row-actions" style={{ flexWrap: "wrap", gap: 8 }}>
            {SESSION_POLICY_PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                className="action-button secondary-button compact-button"
                onClick={() => {
                  setPolicyDraft({ ...preset.values });
                  setPolicySaved("");
                  setPolicyError("");
                }}
                title={preset.description}
                disabled={loadingPolicy || savingPolicy}
              >
                <ShieldCheck size={14} />
                {preset.label}
              </button>
            ))}
          </div>

          <form onSubmit={saveSessionPolicy} className="form-stack">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
              <label>
                Inactivity timeout (minutes, 1–480)
                <input
                  type="number"
                  min={1}
                  max={480}
                  required
                  value={policyDraft.idleTimeoutMinutes}
                  onChange={(e) => setPolicyDraft({ ...policyDraft, idleTimeoutMinutes: e.target.value })}
                  disabled={loadingPolicy || savingPolicy}
                />
                <small style={{ color: "var(--muted)" }}>Logs out after no mouse/keyboard/touch activity.</small>
              </label>

              <label>
                PC lock / hidden screen limit (minutes, 0 = off)
                <input
                  type="number"
                  min={0}
                  max={120}
                  required
                  value={policyDraft.lockTimeoutMinutes}
                  onChange={(e) => setPolicyDraft({ ...policyDraft, lockTimeoutMinutes: e.target.value })}
                  disabled={loadingPolicy || savingPolicy}
                />
                <small style={{ color: "var(--muted)" }}>Locks session when screen/tab is locked or hidden this long.</small>
              </label>

              <label>
                PC sleep / lock clock-jump grace (seconds, 10–600)
                <input
                  type="number"
                  min={10}
                  max={600}
                  required
                  value={policyDraft.sleepLockGraceSeconds}
                  onChange={(e) => setPolicyDraft({ ...policyDraft, sleepLockGraceSeconds: e.target.value })}
                  disabled={loadingPolicy || savingPolicy}
                />
                <small style={{ color: "var(--muted)" }}>Triggers lock if PC clock jumps while asleep/locked.</small>
              </label>

              <label>
                Countdown wait time after idle expires (minutes, 0–60)
                <input
                  type="number"
                  min={0}
                  max={60}
                  required
                  value={policyDraft.countdownMinutes ?? 3}
                  onChange={(e) => {
                    const val = e.target.value;
                    const num = Number(val);
                    setPolicyDraft({
                      ...policyDraft,
                      countdownMinutes: val,
                      warningSeconds: Number.isFinite(num) ? Math.max(0, Math.min(3600, Math.round(num * 60))) : policyDraft.warningSeconds,
                    });
                  }}
                  disabled={loadingPolicy || savingPolicy}
                />
                <small style={{ color: "var(--muted)" }}>
                  After idle time ends, a popup counts down these minutes for the user to confirm or auto-logout (0 = immediate logout).
                </small>
              </label>

              <label>
                Max session lifetime (hours, 1–168)
                <input
                  type="number"
                  min={1}
                  max={168}
                  required
                  value={policyDraft.maxSessionHours}
                  onChange={(e) => setPolicyDraft({ ...policyDraft, maxSessionHours: e.target.value })}
                  disabled={loadingPolicy || savingPolicy}
                />
                <small style={{ color: "var(--muted)" }}>Hard cap requiring fresh sign-in even if active.</small>
              </label>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 10 }}>
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={Boolean(policyDraft.logoutOnSleepDetect)}
                  onChange={(e) => setPolicyDraft({ ...policyDraft, logoutOnSleepDetect: e.target.checked })}
                  disabled={loadingPolicy || savingPolicy}
                />
                <span>End session on PC sleep or screen lock detection</span>
              </label>

              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={Boolean(policyDraft.restoreLastPageOnTimeout)}
                  onChange={(e) => setPolicyDraft({ ...policyDraft, restoreLastPageOnTimeout: e.target.checked })}
                  disabled={loadingPolicy || savingPolicy}
                />
                <span>Return user to last working page after timeout/lock</span>
              </label>

              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={Boolean(policyDraft.singleDeviceOnly)}
                  onChange={(e) => setPolicyDraft({ ...policyDraft, singleDeviceOnly: e.target.checked })}
                  disabled={loadingPolicy || savingPolicy}
                />
                <span>Allow only one active session/device per account</span>
              </label>

              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={Boolean(policyDraft.requireReauthOnBrowserClose)}
                  onChange={(e) => setPolicyDraft({ ...policyDraft, requireReauthOnBrowserClose: e.target.checked })}
                  disabled={loadingPolicy || savingPolicy}
                />
                <span>Require fresh sign-in after browser window closes</span>
              </label>
            </div>

            {policyError && <p className="error">{policyError}</p>}
            {policySaved && <p className="success">{policySaved}</p>}

            <div className="row-actions">
              <button type="submit" className="primary" disabled={loadingPolicy || savingPolicy}>
                {savingPolicy ? <Loader small /> : <Clock size={16} />}
                {savingPolicy ? "Saving policy..." : "Save Session Limits"}
              </button>
            </div>
          </form>
        </div>
      </Panel>

      <Panel
        title={`Active & Recent User Sessions (${activeSessionCount} active / ${sortedSessionUsers.length} users)`}
        className="full-span"
        actions={(
          <button
            type="button"
            className="action-button danger-button compact-button"
            disabled={revokingAll || Boolean(revokingId)}
            onClick={handleRevokeAllOthers}
          >
            {revokingAll ? <Loader small /> : <Lock size={15} />}
            {revokingAll ? "Ending sessions..." : "Sign Out All Other Users"}
          </button>
        )}
      >
        {sessionErr && <p className="error">{sessionErr}</p>}
        {sessionMsg && <p className="success">{sessionMsg}</p>}
        <DataTable
          loading={usersLoading && sortedSessionUsers.length === 0}
          loadingText="Loading active user sessions..."
          columns={["User", "Role & School", "Session Status", "Started", "Last Activity", "Last End Reason", "Action"]}
          items={sortedSessionUsers}
          renderRow={(u) => {
            const isSelf = u.id === currentDocId || u.uid === currentDocId;
            const isActive = Boolean(u.activeSessionId);
            const sName = schoolById?.get?.(u.schoolId)?.name || (u.role === "super_admin" ? "All schools" : "-");
            return [
              <div>
                <strong>{u.name || u.username || u.email}</strong>
                <div className="muted" style={{ fontSize: 12 }}>{u.email}</div>
              </div>,
              <div>
                <span>{roleLabel(u.role || "staff")}</span>
                <div className="muted" style={{ fontSize: 12 }}>{sName}</div>
              </div>,
              <span className={`status-pill ${isActive ? "status-approved" : "status-pending_token"}`}>
                {isActive ? (isSelf ? "Active (You)" : "Active") : "Ended"}
              </span>,
              formatSessionTimestamp(u.activeSessionStartedAt || u.lastLoginAt),
              formatSessionTimestamp(u.lastSeenAt || u.lastLoginAt),
              formatEndReasonLabel(u.activeSessionEndReason),
              isSelf ? (
                <span className="muted" style={{ fontSize: 12 }}>Current session</span>
              ) : (
                <button
                  type="button"
                  className="action-button secondary-button compact-button"
                  disabled={revokingAll || revokingId === u.id}
                  onClick={() => handleRevokeUser(u)}
                >
                  {revokingId === u.id ? <Loader small /> : <LogOut size={14} />}
                  {revokingId === u.id ? "Ending..." : "End Session"}
                </button>
              ),
            ];
          }}
        />
      </Panel>
    </>
  );
}

export function SchoolAccessTokensPanel({ schools, schoolId = "", schoolById, profile, isSuper, whatsappSettings }) {
  const effectiveSchoolId = isSuper ? (schoolId || "") : (profile.schoolId || "");
  const tokenFilters = effectiveSchoolId
    ? [["status", "==", "active"], ["schoolId", "==", effectiveSchoolId]]
    : isSuper
      ? [["status", "==", "active"]]
      : [["status", "==", "active"], ["schoolId", "==", "__none__"]];
  const { items: tokens, loading: tokensLoading, error: tokensError } = useCollection("accessTokens", tokenFilters, "createdAt");
  const [tokenSchoolId, setTokenSchoolId] = useState(effectiveSchoolId);
  const [tokenRecipientPhone, setTokenRecipientPhone] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [generatedNotice, setGeneratedNotice] = useState("");
  const [copiedCode, setCopiedCode] = useState("");
  const deletingExpiredRef = useRef(new Set());

  useEffect(() => {
    setTokenSchoolId(effectiveSchoolId);
  }, [effectiveSchoolId]);

  useEffect(() => {
    if (!tokens.length) return undefined;
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [tokens.length]);

  useEffect(() => {
    tokens.forEach((item) => {
      const expMs = parseTimestampMs(item.expiresAt);
      if (expMs > 0 && expMs <= Date.now() && !deletingExpiredRef.current.has(item.id)) {
        deletingExpiredRef.current.add(item.id);
        deleteDoc(doc(db, "accessTokens", item.id)).catch(() => {
          deletingExpiredRef.current.delete(item.id);
        });
      }
    });
  }, [tokens]);

  const activeTokens = useMemo(
    () => tokens.filter((item) => {
      const expMs = parseTimestampMs(item.expiresAt);
      return !expMs || expMs > now;
    }),
    [tokens, now],
  );

  async function createToken(event) {
    event.preventDefault();
    setFormError("");
    setGeneratedNotice("");
    const targetSchoolId = String(isSuper ? tokenSchoolId : (profile.schoolId || "")).trim();
    if (!targetSchoolId) {
      setFormError("Select a school before generating an access token.");
      return;
    }
    const code = makeAccessToken();
    const selected = schoolById.get(targetSchoolId);
    const recipientPhone = normalizeWhatsAppNumber(tokenRecipientPhone, whatsappSettings.countryCode);
    setBusy(true);
    try {
      await setDoc(doc(db, "accessTokens", code), {
        code,
        schoolId: targetSchoolId,
        schoolName: selected?.name || "",
        status: "active",
        expiresAt: tokenDeadline(),
        recipientPhone,
        createdBy: profile.uid || profile.docId || "",
        whatsappStatus: recipientPhone && whatsappSettings.enabled ? "ready" : "not_ready",
        createdAt: serverTimestamp(),
      });
      recordActivity({
        action: "access_tokens.created",
        actor: profile,
        schoolId: targetSchoolId,
        entity: "accessTokens",
        entityId: code,
        details: { schoolName: selected?.name || "", expiresInMinutes: 5, recipientPhoneProvided: Boolean(recipientPhone) },
      });
      setGeneratedNotice(`Token ${code} generated for ${selected?.name || targetSchoolId}. Share it with the new user to register or verify.`);
      if (isSuper && !effectiveSchoolId) {
        setTokenSchoolId("");
      }
      setTokenRecipientPhone("");
    } catch (err) {
      setFormError(err?.message || "Failed to generate access token.");
    } finally {
      setBusy(false);
    }
  }

  async function copyTokenCode(code) {
    try {
      await navigator.clipboard?.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode((prev) => (prev === code ? "" : prev)), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  return (
    <Panel title="School access tokens" className="full-span" style={{ position: "relative" }}>
      <LoadingOverlay active={busy} label="Generating access token..." sublabel="Saving school token" />
      {(tokensError || formError) && <p className="error">{formError || tokensError}</p>}
      {generatedNotice && <p className="success">{generatedNotice}</p>}
      <form onSubmit={createToken} className="inline-form token-create-form">
        {isSuper ? (
          <select required value={tokenSchoolId} onChange={(e) => setTokenSchoolId(e.target.value)}>
            <option value="">Select school</option>
            {schools.map((schoolItem) => <option key={schoolItem.id} value={schoolItem.id}>{schoolItem.name}</option>)}
          </select>
        ) : <input value={schoolById.get(profile.schoolId)?.name || "Assigned school"} disabled />}
        <input
          inputMode="tel"
          placeholder="Recipient WhatsApp number"
          value={tokenRecipientPhone}
          onChange={(e) => setTokenRecipientPhone(e.target.value)}
        />
        <button className="primary" disabled={busy}>
          {busy ? <Loader small /> : <Plus size={17} />}
          {busy ? "Generating..." : "Generate"}
        </button>
      </form>
      <DataTable
        loading={tokensLoading}
        loadingText="Loading access tokens..."
        columns={["Token", "School", "Recipient", "Expires in", "Action"]}
        rows={activeTokens.map((item) => {
          const schoolName = item.schoolName || schoolById.get(item.schoolId)?.name || "-";
          const message = buildTokenMessage(whatsappSettings.template, { token: item.code, schoolName });
          const whatsappUrl = whatsappSettings.enabled ? buildWhatsAppUrl(item.recipientPhone, message, whatsappSettings.countryCode) : "";
          const expMs = parseTimestampMs(item.expiresAt);
          return [
            item.code,
            schoolName,
            item.recipientPhone || "-",
            expMs ? formatCountdown(expMs - now) : "05:00",
            <div className="row-actions" style={{ gap: 6, flexWrap: "wrap" }}>
              <button
                type="button"
                className="action-button secondary-button compact-button"
                onClick={() => copyTokenCode(item.code)}
                title="Copy token"
              >
                {copiedCode === item.code ? <Check size={15} /> : <Copy size={15} />}
                {copiedCode === item.code ? "Copied" : "Copy"}
              </button>
              {whatsappUrl && (
                <a
                  className="button-link"
                  href={whatsappUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => recordActivity({
                    action: "access_tokens.whatsapp_opened",
                    actor: profile,
                    schoolId: item.schoolId,
                    entity: "accessTokens",
                    entityId: item.code,
                    details: { recipientPhone: item.recipientPhone || "" },
                  })}
                >
                  <MessageCircle size={17} /> Send
                </a>
              )}
            </div>,
          ];
        })}
      />
    </Panel>
  );
}

export function SuperAdminBackupPanel(props) {
  if (props?.profile?.role !== "super_admin") {
    return null;
  }
  return <SuperAdminBackupPanelInner {...props} />;
}

function SuperAdminBackupPanelInner({ schools, schoolId = "", currentSchool = null, users = [], activityLogs = [], profile, activeYear, availableYears, section = "backup" }) {
  const [busyMode, setBusyMode] = useState("");
  const [backupMessage, setBackupMessage] = useState("");
  const [backupError, setBackupError] = useState("");
  const [dbStatus, setDbStatus] = useState({ loading: section !== "migration", provider: "none", sqlConfigured: false, schemaReady: false, error: "" });
  const [googleClientId, setGoogleClientId] = useState("");
  const [restorePreview, setRestorePreview] = useState(null);
  const [restoreMode, setRestoreMode] = useState("merge");
  const [confirmDbSwitch, setConfirmDbSwitch] = useState(false);
  const [mirrorInfo, setMirrorInfo] = useState(null);
  const [fsSyncForm, setFsSyncForm] = useState({
    apiKey: "",
    authDomain: "",
    projectId: "",
    storageBucket: "",
    messagingSenderId: "",
    appId: "",
  });
  const [fsSnippetText, setFsSnippetText] = useState("");
  const [migDialect, setMigDialect] = useState("postgres");
  const [migSchoolId, setMigSchoolId] = useState(() => schoolId || schools[0]?.id || "school_1");
  const [migYear, setMigYear] = useState(() => String(activeYear || currentYear));
  const [migShowTableMap, setMigShowTableMap] = useState(false);
  const [migTables, setMigTables] = useState({
    schools: "schools",
    classes: "classes",
    feeNames: "fee_names",
    bankAccounts: "bank_accounts",
    feeTypes: "fee_types",
    students: "students",
    payments: "payments",
    payrollEmployees: "payroll_employees",
    payrollSettings: "payroll_settings",
    payrollContributions: "payroll_contributions",
    payrollLoans: "payroll_loans",
    payrolls: "payrolls",
  });
  const [migResult, setMigResult] = useState(null);
  const [migCopied, setMigCopied] = useState(false);
  const maxMigYear = currentYear + 1;
  const [excelMigSchoolId, setExcelMigSchoolId] = useState(() => schoolId || schools[0]?.id || "");
  const [excelMigYear, setExcelMigYear] = useState(() => String(Math.min(Number(activeYear || currentYear), currentYear + 1)));
  const [excelMigIncludeFees, setExcelMigIncludeFees] = useState(true);
  const [excelMigIncludePayroll, setExcelMigIncludePayroll] = useState(true);
  const [excelMigMode, setExcelMigMode] = useState("merge");
  const [excelMigPreview, setExcelMigPreview] = useState(null);
  const [excelMigPromoteEnabled, setExcelMigPromoteEnabled] = useState(false);
  const [excelMigPromoteSelectedKeys, setExcelMigPromoteSelectedKeys] = useState([]);
  const [excelMigPromoteClassMap, setExcelMigPromoteClassMap] = useState({});
  const [excelMigShowAssessmentTable, setExcelMigShowAssessmentTable] = useState(false);
  const [excelMigProgress, setExcelMigProgress] = useState(null);
  const [excelMigMessage, setExcelMigMessage] = useState("");
  const [excelMigError, setExcelMigError] = useState("");
  const [showApiConfig, setShowApiConfig] = useState(false);
  const [apiUrlInput, setApiUrlInput] = useState(() => getConfiguredBackendUrl());
  const [apiMsg, setApiMsg] = useState({ type: "", text: "" });
  const [panelSyncProgress, setPanelSyncProgress] = useState(() => getCurrentSyncProgress());

  useEffect(() => {
    if (schoolId) {
      setExcelMigSchoolId(schoolId);
      setMigSchoolId(schoolId);
    } else if (!excelMigSchoolId && schools[0]?.id) {
      setExcelMigSchoolId(schools[0].id);
    }
  }, [schoolId, schools]);

  useEffect(() => {
    if (activeYear) {
      setExcelMigYear(String(Math.min(Number(activeYear), currentYear + 1)));
      setMigYear(String(activeYear));
    }
  }, [activeYear]);

  useEffect(() => {
    return subscribeSyncProgress((prog) => {
      setPanelSyncProgress(prog);
      if (!prog.active && prog.phase === "done") {
        refreshDbStatus(true).catch(() => {});
      }
    });
  }, []);

  async function refreshDbStatus(force = false) {
    setDbStatus((prev) => ({ ...prev, loading: true }));
    const [next, installInfo, mirrorRes] = await Promise.all([
      getNeonStatus(force),
      getInstallStatus(force).catch(() => ({})),
      fetchMirrorSyncStatus().catch(() => null),
    ]);
    setDbStatus({ loading: false, ...next });
    if (mirrorRes) {
      setMirrorInfo(mirrorRes);
    }
    if (typeof installInfo.googleClientId === "string") {
      setGoogleClientId(installInfo.googleClientId);
    }
    if (installInfo.firebaseConfig && typeof installInfo.firebaseConfig === "object") {
      setFsSyncForm({
        apiKey: installInfo.firebaseConfig.apiKey || "",
        authDomain: installInfo.firebaseConfig.authDomain || "",
        projectId: installInfo.firebaseConfig.projectId || "",
        storageBucket: installInfo.firebaseConfig.storageBucket || "",
        messagingSenderId: installInfo.firebaseConfig.messagingSenderId || "",
        appId: installInfo.firebaseConfig.appId || "",
      });
    }
  }

  useEffect(() => {
    if (section === "migration") return undefined;
    refreshDbStatus(true);
    function handleDatabasesSynced(event) {
      refreshDbStatus(true);
      if (event?.detail?.message) {
        setBackupMessage(event.detail.message);
      }
    }
    window.addEventListener("sfs-databases-synced", handleDatabasesSynced);
    return () => window.removeEventListener("sfs-databases-synced", handleDatabasesSynced);
  }, [section]);

  async function handleDatabaseBackup() {
    if (busyMode) return;
    setBusyMode("database");
    setBackupMessage("");
    setBackupError("");
    try {
      const result = await runDatabaseBackup({
        profile,
        preloaded: { schools, users, activityLogs },
      });
      const seconds = (result.durationMs / 1000).toFixed(2);
      const partialNote = result.failedCollections.length
        ? ` (${result.failedCollections.length} collection(s) skipped)`
        : "";
      setBackupMessage(
        `Data backup ready: ${result.filename} (${result.totalDocuments} records across ${result.totalCollections} collections, ${formatByteSize(result.sizeBytes)}, ${seconds}s)${partialNote}.`,
      );
    } catch (err) {
      setBackupError(err?.message || "Failed to create data backup.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleSystemBackup() {
    if (busyMode) return;
    setBusyMode("system");
    setBackupMessage("");
    setBackupError("");
    try {
      const result = await runSystemBackup({
        profile,
        preloaded: { schools, users },
        activeYear,
        availableYears,
      });
      const seconds = (result.durationMs / 1000).toFixed(2);
      const partialNote = result.failedCollections.length
        ? ` (${result.failedCollections.length} collection(s) skipped)`
        : "";
      setBackupMessage(
        `System backup ready: ${result.filename} (${result.totalDocuments} system config records, ${formatByteSize(result.sizeBytes)}, ${seconds}s)${partialNote}.`,
      );
    } catch (err) {
      setBackupError(err?.message || "Failed to create system backup.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleSelectRestoreFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusyMode("inspect_restore");
    setBackupMessage("");
    setBackupError("");
    try {
      const parsed = await inspectBackupFile(file);
      setRestorePreview(parsed);
      setRestoreMode("merge");
    } catch (err) {
      setRestorePreview(null);
      setBackupError(err?.message || "Could not read backup file.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleConfirmRestore() {
    if (!restorePreview || busyMode) return;
    setBusyMode("restore");
    setBackupMessage("");
    setBackupError("");
    try {
      const res = await restoreBackupBundle({
        collections: restorePreview.collections,
        mode: restoreMode,
      });
      const restoredTotal = Object.values(res.restoredCounts || {}).reduce((sum, n) => sum + Number(n || 0), 0);
      const colCount = Object.keys(res.restoredCounts || {}).length;
      setBackupMessage(
        `Restore complete (${restoreMode}): restored ${restoredTotal} records across ${colCount} collections with exact IDs preserved.`,
      );
      setRestorePreview(null);
    } catch (err) {
      setBackupError(err?.message || "Failed to restore backup.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleDownloadNeonSql(targetProvider) {
    if (busyMode) return;
    setBusyMode("neon_sql");
    setBackupMessage("");
    setBackupError("");
    try {
      const resolved =
        targetProvider ||
        (dbStatus.provider === "mysql" ? "mysql" : dbStatus.provider === "sqlite" ? "sqlite" : "postgres");
      const info = await fetchNeonSchemaInfo(resolved);
      const filename =
        resolved === "mysql"
          ? "school-fees-mysql-schema.sql"
          : resolved === "sqlite"
            ? "school-fees-sqlite-schema.sql"
            : "school-fees-postgres-schema.sql";
      const sqlBlob = new Blob([info.sql || ""], { type: "application/sql;charset=utf-8" });
      triggerBlobDownload(sqlBlob, filename);
      setBackupMessage(`Downloaded ${filename} (${info.tables?.length || 19} tables ready).`);
    } catch (err) {
      setBackupError(err?.message || "Failed to download SQL schema.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleInitNeonTables() {
    if (busyMode) return;
    setBusyMode("neon_init");
    setBackupMessage("");
    setBackupError("");
    try {
      const res = await initializeNeonTables();
      await refreshDbStatus(true);
      const totalRows = Object.values(res.counts || {}).reduce((sum, n) => sum + Number(n || 0), 0);
      setBackupMessage(`Storage tables verified (${res.tables || 19} tables, ${totalRows} total records).`);
    } catch (err) {
      setBackupError(err?.message || "Failed to verify storage tables.");
    } finally {
      setBusyMode("");
    }
  }

  function handleMigrateToNeon() {
    if (busyMode) return;
    setBackupMessage("");
    setBackupError("");
    window.dispatchEvent(new CustomEvent("sfs-open-sync-review", { detail: { interactiveSignIn: true } }));
  }

  async function handleSaveGoogleOAuth(event) {
    event.preventDefault();
    if (busyMode) return;
    setBusyMode("oauth_save");
    setBackupMessage("");
    setBackupError("");
    try {
      await updateAdminAuthConfig({ googleClientId: googleClientId.trim() });
      setBackupMessage(
        googleClientId.trim()
          ? "Saved Google OAuth Client ID for Google Sign-In."
          : "Cleared Google OAuth Client ID.",
      );
    } catch (err) {
      setBackupError(err?.message || "Failed to update Google OAuth Client ID.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleSwitchDatabase() {
    if (busyMode) return;
    setBusyMode("db_switch");
    setBackupMessage("");
    setBackupError("");
    try {
      await switchDatabaseEngine();
      await unifiedSignOut();
      window.location.reload();
    } catch (err) {
      setBackupError(err?.message || "Failed to open database switcher.");
      setConfirmDbSwitch(false);
    } finally {
      setBusyMode("");
    }
  }

  function handleSyncMirrorDatabases() {
    if (busyMode) return;
    setBackupMessage("");
    setBackupError("");
    window.dispatchEvent(new CustomEvent("sfs-open-sync-review", { detail: { interactiveSignIn: true } }));
  }

  function handlePasteFsSnippet(rawText) {
    setFsSnippetText(rawText);
    const parsed = parseFirebaseConfigSnippet(rawText);
    if (!parsed) return;
    setFsSyncForm((prev) => ({
      apiKey: parsed.apiKey || prev.apiKey,
      authDomain: parsed.authDomain || prev.authDomain,
      projectId: parsed.projectId || prev.projectId,
      storageBucket: parsed.storageBucket || prev.storageBucket,
      messagingSenderId: parsed.messagingSenderId || prev.messagingSenderId,
      appId: parsed.appId || prev.appId,
    }));
  }

  async function handleSaveFirestoreSyncConfig(event) {
    event.preventDefault();
    if (busyMode) return;
    setBusyMode("fs_save");
    setBackupMessage("");
    setBackupError("");
    try {
      const cleanCfg = {
        apiKey: fsSyncForm.apiKey.trim(),
        authDomain: fsSyncForm.authDomain.trim(),
        projectId: fsSyncForm.projectId.trim(),
        storageBucket: fsSyncForm.storageBucket.trim(),
        messagingSenderId: fsSyncForm.messagingSenderId.trim(),
        appId: fsSyncForm.appId.trim(),
      };
      if (!cleanCfg.apiKey || !cleanCfg.authDomain || !cleanCfg.projectId || !cleanCfg.appId) {
        throw new Error("Enter apiKey, authDomain, projectId, and appId (or paste the firebaseConfig snippet above).");
      }
      await testInstallConnection({ provider: "firebase", firebaseConfig: cleanCfg });
      await updateAdminAuthConfig({ firebaseConfig: cleanCfg });
      await refreshDbStatus(true);
      setBackupMessage(
        `Verified and connected Cloud Firestore Sync (${cleanCfg.projectId}). Click "Review & Sync SQLite <-> Firestore" to inspect and approve sync without data loss.`,
      );
      window.dispatchEvent(new CustomEvent("sfs-open-sync-review", { detail: { interactiveSignIn: true } }));
    } catch (err) {
      setBackupError(err?.message || "Failed to verify Cloud Firestore Sync configuration.");
    } finally {
      setBusyMode("");
    }
  }

  function handlePullAndSyncFirestore() {
    if (busyMode) return;
    setBackupMessage("");
    setBackupError("");
    window.dispatchEvent(new CustomEvent("sfs-open-sync-review", { detail: { interactiveSignIn: true } }));
  }

  async function handleDownloadSqliteBackup() {
    if (busyMode) return;
    setBusyMode("mirror_download");
    setBackupMessage("");
    setBackupError("");
    try {
      const blob = await downloadSqliteBackupFile();
      triggerBlobDownload(blob, "school-fees-backup.sqlite");
      setBackupMessage(`Downloaded local SQLite backup (${formatByteSize(blob.size)}).`);
    } catch (err) {
      setBackupError(err?.message || "Failed to download SQLite backup file.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleGenerateMigrationSql() {
    if (busyMode) return;
    setBusyMode("migration_sql");
    setBackupMessage("");
    setBackupError("");
    setMigCopied(false);
    try {
      const res = await generateExternalMigrationSql({
        dialect: migDialect,
        defaultSchoolId: migSchoolId.trim() || "school_1",
        defaultYear: Number(migYear || activeYear || currentYear),
        tables: migTables,
      });
      setMigResult(res);
      setBackupMessage(
        `Generated ${res.dialect.toUpperCase()} extraction SQL (${res.collectionsIncluded?.length || 12} collections mapped cleanly to our backup schema).`,
      );
    } catch (err) {
      setBackupError(err?.message || "Failed to generate migration SQL.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleCopyMigrationSql() {
    if (!migResult?.sql || !navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(migResult.sql);
      setMigCopied(true);
      window.setTimeout(() => setMigCopied(false), 1800);
    } catch {
      setBackupError("Clipboard write is blocked by your browser. Use Download .sql instead.");
    }
  }

  function handleDownloadMigrationSql() {
    if (!migResult?.sql) return;
    const blob = new Blob([migResult.sql], { type: "application/sql;charset=utf-8" });
    triggerBlobDownload(blob, migResult.filename || `school-fees-pull-${migResult.dialect}.sql`);
  }

  const selectedExcelSchool = schools.find((s) => s.id === excelMigSchoolId) || currentSchool || schools[0] || null;
  const excelYearOptions = useMemo(() => {
    const schoolYears = Array.isArray(selectedExcelSchool?.academicYears) ? selectedExcelSchool.academicYears : [];
    const baseYears = [
      ...schoolYears,
      ...(Array.isArray(availableYears) ? availableYears : []),
      activeYear,
      currentYear - 5,
      currentYear - 4,
      currentYear - 3,
      currentYear - 2,
      currentYear - 1,
      currentYear,
      maxMigYear,
    ]
      .map((y) => Number(y))
      .filter((y) => Number.isFinite(y) && y >= 2000 && y <= maxMigYear);
    return Array.from(new Set(baseYears)).sort((a, b) => a - b);
  }, [selectedExcelSchool, availableYears, activeYear, maxMigYear]);

  async function handleDownloadExcelTemplate(templateMode) {
    if (busyMode) return;
    if (!selectedExcelSchool?.id) {
      setExcelMigError("Select a target school before downloading an Excel template.");
      return;
    }
    const targetYr = Number(excelMigYear);
    if (!Number.isFinite(targetYr) || targetYr < 2000 || targetYr > 2100) {
      setExcelMigError("Enter a valid academic year (e.g., 2026).");
      return;
    }
    if (targetYr > maxMigYear) {
      setExcelMigError(
        `Cannot use academic year ${targetYr}. The system supports up to one year ahead of ${currentYear} (maximum ${maxMigYear}).`,
      );
      return;
    }
    if (!excelMigIncludeFees && !excelMigIncludePayroll) {
      setExcelMigError("Select at least one migration scope (School Fees or Payroll).");
      return;
    }
    setBusyMode(templateMode === "existing" ? "excel_export" : "excel_template");
    setExcelMigError("");
    setExcelMigMessage("");
    try {
      const res = await downloadSchoolYearExcelTemplate({
        school: selectedExcelSchool,
        year: targetYr,
        mode: templateMode,
        includeFees: excelMigIncludeFees,
        includePayroll: excelMigIncludePayroll,
      });
      setExcelMigMessage(
        templateMode === "existing"
          ? `Downloaded prefilled Excel workbook "${res.filename}" for ${res.schoolName} (${res.year}).`
          : `Downloaded blank Excel migration template "${res.filename}" for ${res.schoolName} (${res.year}).`,
      );
    } catch (err) {
      setExcelMigError(err?.message || "Failed to generate Excel migration template.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleDownloadSqlTemplate(templateMode) {
    if (busyMode) return;
    if (!selectedExcelSchool?.id) {
      setExcelMigError("Select a target school before downloading a SQL file.");
      return;
    }
    const targetYr = Number(excelMigYear);
    if (!Number.isFinite(targetYr) || targetYr < 2000 || targetYr > 2100) {
      setExcelMigError("Enter a valid academic year (e.g., 2026).");
      return;
    }
    if (targetYr > maxMigYear) {
      setExcelMigError(
        `Cannot use academic year ${targetYr}. The system supports up to one year ahead of ${currentYear} (maximum ${maxMigYear}).`,
      );
      return;
    }
    if (!excelMigIncludeFees && !excelMigIncludePayroll) {
      setExcelMigError("Select at least one migration scope (School Fees or Payroll).");
      return;
    }
    setBusyMode(templateMode === "existing" ? "sql_export" : "sql_template");
    setExcelMigError("");
    setExcelMigMessage("");
    try {
      const res = await downloadSchoolYearSqlTemplate({
        school: selectedExcelSchool,
        year: targetYr,
        mode: templateMode,
        includeFees: excelMigIncludeFees,
        includePayroll: excelMigIncludePayroll,
      });
      setExcelMigMessage(
        templateMode === "existing"
          ? `Downloaded SQL data export "${res.filename}" with CREATE TABLE and INSERT data for ${res.schoolName} (${res.year}).`
          : `Downloaded sample SQL file "${res.filename}" with CREATE TABLE schemas and sample INSERT data for ${res.schoolName} (${res.year}).`,
      );
    } catch (err) {
      setExcelMigError(err?.message || "Failed to generate SQL migration file.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleSelectExcelMigrationFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!selectedExcelSchool?.id) {
      setExcelMigError("Select a target school before uploading a migration file.");
      return;
    }
    const targetYr = Number(excelMigYear);
    if (!Number.isFinite(targetYr) || targetYr < 2000 || targetYr > 2100) {
      setExcelMigError("Enter a valid target academic year before uploading.");
      return;
    }
    if (targetYr > maxMigYear) {
      setExcelMigError(
        `Cannot upload for academic year ${targetYr}. The system supports up to one year ahead of ${currentYear} (maximum ${maxMigYear}).`,
      );
      return;
    }
    setBusyMode("excel_inspect");
    setExcelMigError("");
    setExcelMigMessage("");
    setExcelMigProgress(null);
    try {
      const inspected = await inspectSchoolYearExcelMigration(file, {
        targetSchoolId: selectedExcelSchool.id,
        targetYear: targetYr,
      });
      setExcelMigPreview(inspected);
      setExcelMigMode("merge");
      const assessments = inspected?.feeAndPromotionAnalysis?.studentAssessments || [];
      const eligible = assessments.filter((item) => item.eligibleForPromotion);
      const classMap = {};
      eligible.forEach((item) => {
        classMap[item.rowKey] = item.suggestedNextClassName || "";
      });
      setExcelMigPromoteEnabled(false);
      setExcelMigPromoteSelectedKeys(eligible.map((item) => item.rowKey));
      setExcelMigPromoteClassMap(classMap);
      setExcelMigShowAssessmentTable(assessments.length > 0 && assessments.length <= 25);
    } catch (err) {
      setExcelMigPreview(null);
      setExcelMigPromoteEnabled(false);
      setExcelMigPromoteSelectedKeys([]);
      setExcelMigPromoteClassMap({});
      setExcelMigError(err?.message || "Could not read migration file.");
    } finally {
      setBusyMode("");
    }
  }

  async function handleConfirmExcelMigrationImport() {
    if (!excelMigPreview || busyMode) return;
    if (!selectedExcelSchool?.id) {
      setExcelMigError("Select a target school first.");
      return;
    }
    const targetYr = Number(excelMigYear);
    if (!Number.isFinite(targetYr) || targetYr < 2000 || targetYr > 2100) {
      setExcelMigError("Enter a valid target academic year.");
      return;
    }
    if (targetYr > maxMigYear) {
      setExcelMigError(
        `Cannot import for academic year ${targetYr}. The system supports up to one year ahead of ${currentYear} (maximum ${maxMigYear}).`,
      );
      return;
    }
    if (excelMigPromoteEnabled && excelMigPromoteSelectedKeys.length > 0) {
      const missingClass = excelMigPromoteSelectedKeys.find((k) => !String(excelMigPromoteClassMap[k] || "").trim());
      if (missingClass) {
        setExcelMigError("Select or enter the Next Year Class for every student chosen for promotion.");
        return;
      }
    }
    const fmtLabel = excelMigPreview.sourceFormat === "sql" ? "SQL" : "Excel";
    setBusyMode("excel_import");
    setExcelMigError("");
    setExcelMigMessage("");
    setExcelMigProgress({ percent: 4, message: `Preparing ${fmtLabel} import...` });
    try {
      const res = await executeSchoolYearExcelMigration({
        preview: excelMigPreview,
        targetSchoolId: selectedExcelSchool.id,
        targetYear: targetYr,
        mode: excelMigMode,
        profile,
        promotionOptions: excelMigPromoteEnabled
          ? {
              enabled: true,
              selectedKeys: excelMigPromoteSelectedKeys,
              targetClassesByKey: excelMigPromoteClassMap,
            }
          : null,
        onProgress: (prog) => setExcelMigProgress(prog),
      });
      const promotedNote = res.promotedCount > 0
        ? ` • ${res.promotedCount} fee-cleared student(s) promoted to ${res.promotedYear}`
        : "";
      const summaryMsg = `${fmtLabel} migration completed for ${selectedExcelSchool.name} (${res.year}): ${res.totalCreated} created, ${res.totalUpdated} updated, ${res.totalSkipped} skipped${promotedNote}.`;
      setExcelMigMessage(summaryMsg);
      setBackupMessage(summaryMsg);
      setExcelMigPreview(null);
      setExcelMigPromoteEnabled(false);
      setExcelMigPromoteSelectedKeys([]);
      setExcelMigPromoteClassMap({});
    } catch (err) {
      setExcelMigError(err?.message || `Failed to import ${fmtLabel} migration file.`);
    } finally {
      setBusyMode("");
      setExcelMigProgress(null);
    }
  }

  const isSqlLive = dbStatus.provider !== "firebase" && dbStatus.provider !== "none" && dbStatus.schemaReady;
  const showDatabaseSection = section === "database" || section === "all";
  const showBackupSection = section === "backup" || section === "all";
  const showMigrationSection = section === "migration" || section === "all";
  const panelTitle =
    section === "migration"
      ? "School & Academic Year Migration (Excel & SQL)"
      : section === "database"
        ? "Database Engine, Sync & System Settings"
        : "Backup, Restore & Deployment Archives";

  return (
    <Panel title={panelTitle} className="full-span">
      <div className="backup-panel-body">
        {showDatabaseSection && (
        <div className="backup-button-grid">
          <div className="backup-card">
            <div>
              <strong>Active Primary (Default) Database</strong>
              <small>
                <strong>Engine:</strong> {mirrorInfo?.primaryLabel || dbStatus.provider || <span className="loading-inline"><Loader small /> Checking...</span>}
                <br />
                <strong>Target:</strong> <code>{mirrorInfo?.primaryTarget || (dbStatus.loading ? <span className="loading-inline"><Loader small /> Checking...</span> : "Configured")}</code>
                <br />
                <strong>Mode:</strong>{" "}
                {mirrorInfo?.failoverActive
                  ? "Failover Active (Serving from SQLite Backup)"
                  : dbStatus.schemaReady
                    ? "Connected & Active"
                    : dbStatus.loading
                      ? <span className="loading-inline"><Loader small /> Verifying...</span>
                      : "Unavailable (Failover Ready)"}
              </small>
            </div>
          </div>
          <div className="backup-card">
            <div>
              <strong>Local SQLite Backup &amp; Failover Database</strong>
              <small>
                <strong>File:</strong> <code>{mirrorInfo?.backupRelativePath || "data/school-fees-backup.sqlite"}</code>
                <br />
                <strong>Synced Records:</strong> {mirrorInfo?.totalMirroredRecords ?? 0}
                {mirrorInfo?.fileSizeBytes ? ` (${formatByteSize(mirrorInfo.fileSizeBytes)})` : ""}
                {mirrorInfo?.pendingOutboxCount ? ` • ${mirrorInfo.pendingOutboxCount} pending sync` : ""}
                <br />
                <strong>Last Manual Sync:</strong>{" "}
                {mirrorInfo?.lastSyncAt ? new Date(mirrorInfo.lastSyncAt).toLocaleString() : "Ready (auto-mirror on writes)"}
              </small>
            </div>
          </div>
          {(mirrorInfo?.backupDatabases || []).map((bDb, idx) => (
            <div className="backup-card" key={`${bDb.provider}-${idx}`}>
              <div>
                <strong>Backup Database #{idx + 1}</strong>
                <small>
                  <strong>Engine:</strong> {bDb.label}
                  <br />
                  <strong>Target:</strong> <code>{bDb.targetSummary}</code>
                  <br />
                  <strong>Role:</strong> {bDb.roleLabel || "Automatic Backup Replica"}
                </small>
              </div>
            </div>
          ))}
          <div className="backup-card">
            <div>
              <strong>Cloud Firestore Sync Partner</strong>
              <small>
                <strong>Project:</strong>{" "}
                <code>{mirrorInfo?.firestoreProjectId || fsSyncForm.projectId || "Not connected"}</code>
                <br />
                <strong>Role:</strong>{" "}
                {dbStatus.provider === "firebase"
                  ? "Active Primary + SQLite Mirror"
                  : mirrorInfo?.firestoreSyncConfigured || isFirebaseReady()
                    ? "Connected for Old Data Pull & Two-Way Cloud Sync"
                    : "Optional — Paste your firebaseConfig below to pull old data"}
              </small>
            </div>
          </div>
        </div>
        )}

        {showBackupSection && (
        <>
        <p className="notice">
          Super Admin only: download compressed ZIP backups of school records and configuration, or restore an existing
          backup (.zip / .json) with exact record IDs preserved across all 19 collections.
        </p>
        {Array.isArray(mirrorInfo?.backupDatabases) && mirrorInfo.backupDatabases.length > 0 && (
          <div className="backup-restore-card">
            <div className="restore-header-row">
              <div>
                <strong>Configured Multi-Database Backup Targets ({mirrorInfo.backupDatabases.length})</strong>
                <small>
                  Default Primary DB: <strong>{mirrorInfo?.primaryLabel || dbStatus.provider}</strong> (
                  <code>{mirrorInfo?.primaryTarget || "Configured"}</code>). Secondary databases automatically replicated
                  for backup:{" "}
                  {mirrorInfo.backupDatabases.map((b, idx) => (
                    <span key={`${b.provider}-${idx}`}>
                      {idx > 0 ? ", " : ""}
                      <strong>{b.label}</strong> (<code>{b.targetSummary}</code>)
                    </span>
                  ))}
                  .
                </small>
              </div>
            </div>
          </div>
        )}
        <div className="backup-button-grid">
          <div className="backup-card">
            <div>
              <strong>Data backup</strong>
              <small>All 19 collections: schools, students, payments, payrolls, employees, loans, users, tokens, layouts, settings, and activity logs.</small>
            </div>
            <button
              type="button"
              className="primary"
              onClick={handleDatabaseBackup}
              disabled={Boolean(busyMode)}
            >
              {busyMode === "database" ? <Loader small /> : <Database size={17} />}
              {busyMode === "database" ? "Backing up data..." : "Backup Data"}
            </button>
          </div>
          <div className="backup-card">
            <div>
              <strong>System backup</strong>
              <small>System settings, schools, user roles, class/fee/payroll setup templates, and PDF/Excel layouts.</small>
            </div>
            <button
              type="button"
              className="action-button backup-system-button"
              onClick={handleSystemBackup}
              disabled={Boolean(busyMode)}
            >
              {busyMode === "system" ? <Loader small /> : <Server size={17} />}
              {busyMode === "system" ? "Backing up system..." : "Backup System"}
            </button>
          </div>
        </div>

        <div className="backup-restore-card">
          <div className="restore-header-row">
            <div>
              <strong>Restore backup (.zip or .json)</strong>
              <small>
                Restores records from any previous backup archive or External Migration SQL JSON export while preserving
                every document ID, schoolId, classId, studentId, payment, payroll, and layout mapping.
              </small>
            </div>
            <label className="action-button secondary-button" style={{ cursor: busyMode ? "not-allowed" : "pointer" }}>
              {busyMode === "inspect_restore" ? <Loader small /> : <Upload size={16} />}
              {busyMode === "inspect_restore" ? "Reading backup..." : "Choose Backup File"}
              <input
                type="file"
                accept=".zip,.json,application/zip,application/json"
                onChange={handleSelectRestoreFile}
                disabled={Boolean(busyMode)}
                hidden
              />
            </label>
          </div>

          {restorePreview && (
            <div className="restore-preview-box">
              <div>
                <strong>{restorePreview.filename}</strong>{" "}
                <small>
                  ({restorePreview.backupType} backup
                  {restorePreview.createdAt ? ` • ${new Date(restorePreview.createdAt).toLocaleString()}` : ""} • {restorePreview.totalDocuments} total records)
                </small>
              </div>
              <div className="restore-collection-grid">
                {restorePreview.summary.map((item) => (
                  <div key={item.name} className="restore-collection-item">
                    <span>{item.name}</span>
                    <strong>{item.count}</strong>
                  </div>
                ))}
              </div>
              <div className="restore-actions-row">
                <div className="restore-mode-select">
                  <label>
                    <input
                      type="radio"
                      name="restoreMode"
                      value="merge"
                      checked={restoreMode === "merge"}
                      onChange={() => setRestoreMode("merge")}
                    />
                    Merge / Update by exact ID (Recommended)
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="restoreMode"
                      value="replace"
                      checked={restoreMode === "replace"}
                      onChange={() => setRestoreMode("replace")}
                    />
                    Replace target collections cleanly
                  </label>
                </div>
                <div className="row-actions">
                  <button
                    type="button"
                    className="action-button secondary-button"
                    onClick={() => setRestorePreview(null)}
                    disabled={Boolean(busyMode)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={handleConfirmRestore}
                    disabled={Boolean(busyMode)}
                  >
                    {busyMode === "restore" ? <Loader small /> : <Upload size={16} />}
                    {busyMode === "restore"
                      ? "Restoring..."
                      : `Restore ${restorePreview.totalDocuments} Records`}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="backup-restore-card">
          <div className="restore-header-row">
            <div>
              <strong>Local SQLite Backup Archive</strong>
              <small>
                All records are continuously mirrored locally ({mirrorInfo?.totalMirroredRecords ?? 0} records
                {mirrorInfo?.fileSizeBytes ? `, ${formatByteSize(mirrorInfo.fileSizeBytes)}` : ""}).
              </small>
            </div>
            <div className="row-actions">
              <button
                type="button"
                className="action-button secondary-button"
                onClick={handleDownloadSqliteBackup}
                disabled={Boolean(busyMode)}
              >
                {busyMode === "mirror_download" ? <Loader small /> : <Download size={15} />}
                {busyMode === "mirror_download" ? "Preparing..." : "Download .sqlite"}
              </button>
            </div>
          </div>
        </div>
        </>
        )}

        {showMigrationSection && (
        <div className="backup-restore-card">
          <div className="restore-header-row">
            <div>
              <strong>School &amp; Academic Year Migration (Excel .xlsx &amp; SQL .sql)</strong>
              <small>
                Migrate data from a previous system using Excel (<code>.xlsx</code>) or SQL (<code>.sql</code>) files. Download our
                sample SQL file (includes <code>CREATE TABLE</code> definitions and sample <code>INSERT</code> data) or Excel
                template. Supports past years, the current year ({currentYear}), and up to one upcoming year ({maxMigYear})—on
                upload, the system automatically computes each student&apos;s Fee Status from Payments vs Fee_Structure.
              </small>
            </div>
          </div>

          <div className="row-actions" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
            <label>
              Target School
              <select
                value={selectedExcelSchool?.id || ""}
                onChange={(e) => setExcelMigSchoolId(e.target.value)}
                disabled={Boolean(busyMode)}
              >
                {schools.length === 0 && <option value="">No schools registered</option>}
                {schools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.id})
                  </option>
                ))}
              </select>
            </label>
            <label>
              Target Academic Year (Up to {maxMigYear})
              <input
                type="number"
                min={2000}
                max={maxMigYear}
                list="excel-mig-year-options"
                value={excelMigYear}
                onChange={(e) => setExcelMigYear(e.target.value)}
                disabled={Boolean(busyMode)}
                placeholder={String(Math.min(Number(activeYear || currentYear), maxMigYear))}
              />
              <datalist id="excel-mig-year-options">
                {excelYearOptions.map((yr) => (
                  <option key={yr} value={String(yr)} />
                ))}
              </datalist>
            </label>
          </div>

          <div className="restore-mode-select">
            <label>
              <input
                type="checkbox"
                checked={excelMigIncludeFees}
                onChange={(e) => setExcelMigIncludeFees(e.target.checked)}
                disabled={Boolean(busyMode)}
              />
              <span>Include School Fees (Classes, Routes, Fee Structure, Students, Payments)</span>
            </label>
            <label>
              <input
                type="checkbox"
                checked={excelMigIncludePayroll}
                onChange={(e) => setExcelMigIncludePayroll(e.target.checked)}
                disabled={Boolean(busyMode)}
              />
              <span>Include Payroll (Employees, Setup &amp; Banks, Loans, Payroll Runs)</span>
            </label>
          </div>

          <div className="row-actions" style={{ flexWrap: "wrap", gap: 10 }}>
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => handleDownloadExcelTemplate("blank")}
              disabled={Boolean(busyMode) || !selectedExcelSchool?.id}
            >
              {busyMode === "excel_template" ? <Loader small /> : <FileDown size={16} />}
              {busyMode === "excel_template" ? "Preparing Excel..." : "Download Blank Excel (.xlsx)"}
            </button>
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => handleDownloadExcelTemplate("existing")}
              disabled={Boolean(busyMode) || !selectedExcelSchool?.id}
            >
              {busyMode === "excel_export" ? <Loader small /> : <Download size={16} />}
              {busyMode === "excel_export" ? "Exporting Excel..." : "Export Existing Excel (.xlsx)"}
            </button>
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => handleDownloadSqlTemplate("blank")}
              disabled={Boolean(busyMode) || !selectedExcelSchool?.id}
            >
              {busyMode === "sql_template" ? <Loader small /> : <Database size={16} />}
              {busyMode === "sql_template" ? "Preparing Sample SQL..." : "Download Sample SQL (.sql)"}
            </button>
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => handleDownloadSqlTemplate("existing")}
              disabled={Boolean(busyMode) || !selectedExcelSchool?.id}
            >
              {busyMode === "sql_export" ? <Loader small /> : <Download size={16} />}
              {busyMode === "sql_export" ? "Exporting SQL..." : "Export Existing Data (.sql)"}
            </button>
            <label
              className="primary"
              style={{
                cursor: busyMode || !selectedExcelSchool?.id ? "not-allowed" : "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "9px 14px",
                borderRadius: "var(--radius-sm)",
                fontWeight: 600,
                opacity: busyMode || !selectedExcelSchool?.id ? 0.65 : 1,
              }}
            >
              {busyMode === "excel_inspect" ? <Loader small /> : <Upload size={16} />}
              {busyMode === "excel_inspect" ? "Reading Migration File..." : "Upload Excel (.xlsx) or SQL (.sql)"}
              <input
                type="file"
                accept=".xlsx,.xls,.sql,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/sql,text/sql,text/plain"
                onChange={handleSelectExcelMigrationFile}
                disabled={Boolean(busyMode) || !selectedExcelSchool?.id}
                hidden
              />
            </label>
          </div>

          {excelMigProgress && (
            <div className="restore-preview-box">
              <div className="restore-header-row">
                <strong>{excelMigProgress.message || "Importing records..."}</strong>
                <strong>{excelMigProgress.percent}%</strong>
              </div>
              <div style={{ width: "100%", height: 8, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}>
                <div
                  style={{
                    width: `${excelMigProgress.percent || 0}%`,
                    height: "100%",
                    background: "var(--primary, #2563eb)",
                    transition: "width 0.2s ease",
                  }}
                />
              </div>
            </div>
          )}

          {excelMigPreview && (
            <div className="restore-preview-box">
              <div>
                <strong>{excelMigPreview.filename}</strong>{" "}
                <small>
                  ({excelMigPreview.sourceFormat === "sql" ? "SQL (.sql)" : "Excel (.xlsx)"} • {excelMigPreview.totalValidRows} valid rows ready for{" "}
                  <strong>{selectedExcelSchool?.name || excelMigSchoolId}</strong> — Academic Year{" "}
                  <strong>{excelMigYear}</strong>
                  {excelMigPreview.totalSkippedRows > 0 ? ` • ${excelMigPreview.totalSkippedRows} empty/incomplete row(s) skipped` : ""})
                </small>
              </div>
              {excelMigPreview.warnings?.length > 0 && (
                <div className="notice" style={{ margin: 0 }}>
                  {excelMigPreview.warnings.map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                </div>
              )}
              <div className="restore-collection-grid">
                {excelMigPreview.sheetsSummary.map((item) => (
                  <div key={item.key} className="restore-collection-item">
                    <span>{item.label}</span>
                    <strong>{item.count}</strong>
                  </div>
                ))}
              </div>
              {excelMigPreview.feeAndPromotionAnalysis && (() => {
                const analysis = excelMigPreview.feeAndPromotionAnalysis;
                const eligibleStudents = analysis.studentAssessments.filter((s) => s.eligibleForPromotion);
                const selectedSet = new Set(excelMigPromoteSelectedKeys);
                const allEligibleSelected = eligibleStudents.length > 0 && eligibleStudents.every((s) => selectedSet.has(s.rowKey));
                return (
                  <div className="restore-preview-box" style={{ background: "#f8fafc", border: "1px solid #cbd5e1" }}>
                    <div className="restore-header-row">
                      <div>
                        <strong>Fee Completion &amp; Student Promotion Assessment ({analysis.targetYear})</strong>
                        <small>
                          Computed from Payments vs registered fees (Fee_Structure): <strong>{analysis.clearedCount}</strong> fee-cleared,{" "}
                          <strong>{analysis.partialOrUnpaidCount}</strong> owing balance
                          {analysis.noFeeConfigCount > 0 ? `, ${analysis.noFeeConfigCount} without configured fees` : ""}
                          {analysis.promotedFromPriorCount > 0 ? ` • ${analysis.promotedFromPriorCount} recognized from ${analysis.prevYear} (promoted)` : ""}
                          {analysis.alreadyPromotedCount > 0 ? ` • ${analysis.alreadyPromotedCount} already in ${analysis.nextYear}` : ""}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="action-button secondary-button"
                        onClick={() => setExcelMigShowAssessmentTable((prev) => !prev)}
                      >
                        {excelMigShowAssessmentTable ? "Hide Student Breakdown" : `View Student Breakdown (${analysis.totalStudentsEvaluated})`}
                      </button>
                    </div>

                    {eligibleStudents.length > 0 ? (
                      <div style={{ display: "grid", gap: 10 }}>
                        <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600 }}>
                          <input
                            type="checkbox"
                            checked={excelMigPromoteEnabled}
                            onChange={(e) => setExcelMigPromoteEnabled(e.target.checked)}
                            disabled={Boolean(busyMode)}
                          />
                          <span>
                            Option: Promote fee-cleared students to Academic Year {analysis.nextYear} on upload ({eligibleStudents.length} eligible)
                          </span>
                        </label>

                        {excelMigPromoteEnabled && (
                          <div style={{ display: "grid", gap: 8, padding: "10px 12px", background: "#ffffff", borderRadius: 8, border: "1px solid #e2e8f0" }}>
                            <div className="restore-header-row">
                              <label style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600 }}>
                                <input
                                  type="checkbox"
                                  checked={allEligibleSelected}
                                  onChange={() => {
                                    setExcelMigPromoteSelectedKeys(
                                      allEligibleSelected ? [] : eligibleStudents.map((s) => s.rowKey),
                                    );
                                  }}
                                  disabled={Boolean(busyMode)}
                                />
                                <span>
                                  Select all fee-cleared students ({excelMigPromoteSelectedKeys.length}/{eligibleStudents.length} selected)
                                </span>
                              </label>
                            </div>
                            <div className="table-wrap" style={{ maxHeight: 260, overflowY: "auto" }}>
                              <table>
                                <thead>
                                  <tr>
                                    <th>Promote</th>
                                    <th>Student</th>
                                    <th>Class ({analysis.targetYear})</th>
                                    <th>Required Fee</th>
                                    <th>Paid</th>
                                    <th>Promote To Class ({analysis.nextYear})</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {eligibleStudents.map((item) => {
                                    const isChecked = selectedSet.has(item.rowKey);
                                    const classVal = excelMigPromoteClassMap[item.rowKey] ?? item.suggestedNextClassName ?? "";
                                    return (
                                      <tr key={item.rowKey}>
                                        <td>
                                          <input
                                            type="checkbox"
                                            checked={isChecked}
                                            disabled={Boolean(busyMode)}
                                            onChange={() => {
                                              setExcelMigPromoteSelectedKeys((prev) => (
                                                prev.includes(item.rowKey)
                                                  ? prev.filter((k) => k !== item.rowKey)
                                                  : [...prev, item.rowKey]
                                              ));
                                            }}
                                          />
                                        </td>
                                        <td>
                                          <strong>{item.fullName}</strong>
                                          {item.admissionNumber ? <div className="muted" style={{ fontSize: 12 }}>{item.admissionNumber}</div> : null}
                                        </td>
                                        <td>{item.className}</td>
                                        <td className="money-cell">{money.format(item.requiredFee)}</td>
                                        <td className="money-cell">{money.format(item.totalPaid)}</td>
                                        <td>
                                          <input
                                            type="text"
                                            list="excel-mig-next-classes"
                                            value={classVal}
                                            disabled={!isChecked || Boolean(busyMode)}
                                            placeholder={`Class in ${analysis.nextYear}`}
                                            onChange={(e) => {
                                              const nextVal = e.target.value;
                                              setExcelMigPromoteClassMap((prev) => ({ ...prev, [item.rowKey]: nextVal }));
                                            }}
                                            style={{ minWidth: 150 }}
                                          />
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                              <datalist id="excel-mig-next-classes">
                                {(analysis.classNameChoices || []).map((cName) => (
                                  <option key={cName} value={cName} />
                                ))}
                              </datalist>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : (
                      <small style={{ color: "#475569" }}>
                        {analysis.canPromoteNextYear === false
                          ? `Academic year ${analysis.targetYear} is already one year ahead of ${currentYear} (maximum supported year). Further promotions will unlock once ${analysis.targetYear} begins.`
                          : analysis.clearedCount > 0 && analysis.alreadyPromotedCount >= analysis.clearedCount
                            ? `All fee-cleared students in this import are already registered in ${analysis.nextYear}.`
                            : "No unpromoted students have completed 100% of their required fees yet. Students with remaining debt cannot be promoted."}
                      </small>
                    )}

                    {excelMigShowAssessmentTable && analysis.studentAssessments.length > 0 && (
                      <div className="table-wrap" style={{ maxHeight: 280, overflowY: "auto" }}>
                        <table>
                          <thead>
                            <tr>
                              <th>Student</th>
                              <th>Class</th>
                              <th>Required Fee</th>
                              <th>Paid</th>
                              <th>Balance</th>
                              <th>Fee Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {analysis.studentAssessments.map((item) => (
                              <tr key={item.rowKey}>
                                <td>
                                  <strong>{item.fullName}</strong>
                                  {item.admissionNumber ? <div className="muted" style={{ fontSize: 12 }}>{item.admissionNumber}</div> : null}
                                  {item.promotedFromPrior ? (
                                    <div className="muted" style={{ fontSize: 12, color: "#047857" }}>
                                      Promoted from {item.promotedFromYear || analysis.prevYear}
                                      {item.promotedFromClassName ? ` (${item.promotedFromClassName})` : ""}
                                    </div>
                                  ) : null}
                                </td>
                                <td>{item.className}</td>
                                <td className="money-cell">{money.format(item.requiredFee)}</td>
                                <td className="money-cell">{money.format(item.totalPaid)}</td>
                                <td className="money-cell">{money.format(item.balance)}</td>
                                <td>
                                  <span className={`status-pill ${reportStatusClassName(item.feeStatus === "Paid (Cleared)" ? "Paid" : item.feeStatus)}`}>
                                    {item.feeStatus}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })()}
              <div className="restore-actions-row">
                <div className="restore-mode-select">
                  <label>
                    <input
                      type="radio"
                      name="excelMigMode"
                      value="merge"
                      checked={excelMigMode === "merge"}
                      onChange={() => setExcelMigMode("merge")}
                    />
                    Merge / Update matching records (Recommended)
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="excelMigMode"
                      value="skip_existing"
                      checked={excelMigMode === "skip_existing"}
                      onChange={() => setExcelMigMode("skip_existing")}
                    />
                    Skip existing matches &amp; insert new rows only
                  </label>
                </div>
                <div className="row-actions">
                  <button
                    type="button"
                    className="action-button secondary-button"
                    onClick={() => {
                      setExcelMigPreview(null);
                      setExcelMigPromoteEnabled(false);
                      setExcelMigPromoteSelectedKeys([]);
                      setExcelMigPromoteClassMap({});
                    }}
                    disabled={Boolean(busyMode)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={handleConfirmExcelMigrationImport}
                    disabled={Boolean(busyMode)}
                  >
                    {busyMode === "excel_import" ? <Loader small /> : <Upload size={16} />}
                    {busyMode === "excel_import"
                      ? "Importing..."
                      : excelMigPromoteEnabled && excelMigPromoteSelectedKeys.length > 0
                        ? `Upload ${excelMigPreview.totalValidRows} Rows & Promote ${excelMigPromoteSelectedKeys.length} Student(s)`
                        : `Upload ${excelMigPreview.totalValidRows} Rows to ${selectedExcelSchool?.name || "School"} (${excelMigYear})`}
                  </button>
                </div>
              </div>
            </div>
          )}

          {excelMigError && <p className="error" style={{ margin: 0 }}>{excelMigError}</p>}
          {excelMigMessage && <p className="success" style={{ margin: 0 }}>{excelMigMessage}</p>}
        </div>
        )}

        {showDatabaseSection && (
        <>
        <div className="backup-restore-card">
          <div className="restore-header-row">
            <div>
              <strong>External Database Migration SQL Generator (Zero-Mismatch Import)</strong>
              <small>
                Moving data from another SQL database? Generate an extraction query formatted to our exact JSON backup
                structure so exported records match 100% when uploaded into Restore Backup above.
              </small>
            </div>
            <div className="row-actions">
              <button
                type="button"
                className="action-button secondary-button"
                onClick={() => setMigShowTableMap((prev) => !prev)}
              >
                <SlidersHorizontal size={15} />
                {migShowTableMap ? "Hide Source Tables" : "Customize Source Tables"}
              </button>
              <button
                type="button"
                className="primary"
                onClick={handleGenerateMigrationSql}
                disabled={Boolean(busyMode)}
              >
                {busyMode === "migration_sql" ? <Loader small /> : <Database size={15} />}
                {busyMode === "migration_sql" ? "Generating SQL..." : "Generate Migration SQL"}
              </button>
            </div>
          </div>

          <div className="row-actions" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
            <label>
              Source Database Engine
              <select value={migDialect} onChange={(e) => setMigDialect(e.target.value)}>
                <option value="postgres">PostgreSQL / Neon / Supabase</option>
                <option value="mysql">MySQL / MariaDB</option>
                <option value="sqlite">SQLite</option>
              </select>
            </label>
            <label>
              Default School ID
              <input
                list="mig-school-options"
                value={migSchoolId}
                onChange={(e) => setMigSchoolId(e.target.value)}
                placeholder="school_1"
              />
              <datalist id="mig-school-options">
                {schools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.id})
                  </option>
                ))}
              </datalist>
            </label>
            <label>
              Default Academic Year
              <input
                type="number"
                value={migYear}
                onChange={(e) => setMigYear(e.target.value)}
                placeholder={String(currentYear)}
              />
            </label>
          </div>

          {migShowTableMap && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 8, paddingTop: 6 }}>
              {Object.entries(migTables).map(([key, val]) => (
                <label key={key} style={{ fontSize: "0.8rem" }}>
                  Source table for <code>{key}</code>
                  <input
                    value={val}
                    onChange={(e) => setMigTables((prev) => ({ ...prev, [key]: e.target.value }))}
                  />
                </label>
              ))}
            </div>
          )}

          {migResult?.sql && (
            <div className="restore-preview-box">
              <div className="restore-header-row">
                <div>
                  <strong>{migResult.filename}</strong>{" "}
                  <small>
                    Run this query in your external {migResult.dialect.toUpperCase()} database, export the output as{" "}
                    <code>migration-backup.json</code>, and upload it in <strong>Restore backup (.zip or .json)</strong>.
                  </small>
                </div>
                <div className="row-actions">
                  <button type="button" className="action-button secondary-button" onClick={handleCopyMigrationSql}>
                    {migCopied ? <Check size={15} /> : <Copy size={15} />}
                    {migCopied ? "Copied SQL" : "Copy SQL"}
                  </button>
                  <button type="button" className="action-button secondary-button" onClick={handleDownloadMigrationSql}>
                    <Download size={15} />
                    Download .sql
                  </button>
                </div>
              </div>
              <textarea
                readOnly
                rows={11}
                value={migResult.sql}
                style={{ fontFamily: "monospace", fontSize: "12px", width: "100%", resize: "vertical" }}
              />
            </div>
          )}
        </div>

        <div className="backup-restore-card">
          <div className="restore-header-row">
            <div>
              <strong>Local SQLite Backup Synchronization Controls</strong>
              <small>
                All data is continuously mirrored to local SQLite backup ({mirrorInfo?.totalMirroredRecords ?? 0} records
                {mirrorInfo?.fileSizeBytes ? `, ${formatByteSize(mirrorInfo.fileSizeBytes)}` : ""}). If the primary
                database fails, reads and writes continue seamlessly on SQLite and auto-sync back upon recovery
                {mirrorInfo?.pendingOutboxCount ? ` (${mirrorInfo.pendingOutboxCount} pending sync)` : ""}.
              </small>
            </div>
            <div className="row-actions">
              <button
                type="button"
                className="action-button secondary-button"
                onClick={handleSyncMirrorDatabases}
                disabled={Boolean(busyMode)}
              >
                <RefreshCw size={15} />
                Review &amp; Sync Databases
              </button>
              <button
                type="button"
                className="action-button secondary-button"
                onClick={handleDownloadSqliteBackup}
                disabled={Boolean(busyMode)}
              >
                {busyMode === "mirror_download" ? <Loader small /> : <Download size={15} />}
                {busyMode === "mirror_download" ? "Preparing..." : "Download .sqlite"}
              </button>
            </div>
          </div>
          {panelSyncProgress && (panelSyncProgress.active || panelSyncProgress.phase === "done") && (
            <SyncProgressCard progress={panelSyncProgress} />
          )}
        </div>

        {dbStatus.provider !== "firebase" && (
          <form className="backup-restore-card" onSubmit={handleSaveFirestoreSyncConfig}>
            <div className="restore-header-row">
              <div>
                <strong>Cloud Firestore Sync &amp; Old Data Recovery (SQLite &lt;-&gt; Firestore)</strong>
                <small>
                  Attach your Firebase project alongside {mirrorInfo?.primaryLabel || "SQLite"} so old Firestore data
                  is inspected first and synced losslessly upon Super Admin approval.
                </small>
              </div>
              <div className="row-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={handlePullAndSyncFirestore}
                  disabled={Boolean(busyMode) || (!isFirebaseReady() && !mirrorInfo?.firestoreSyncConfigured)}
                >
                  <RefreshCw size={15} />
                  Review &amp; Sync SQLite &lt;-&gt; Firestore
                </button>
              </div>
            </div>
            <label>
              Quick Paste <code>firebaseConfig</code> snippet (from Firebase Console -&gt; Project Settings -&gt; General)
              <textarea
                rows={3}
                placeholder={'const firebaseConfig = {\n  apiKey: "...",\n  authDomain: "...",\n  projectId: "...",\n  appId: "..."\n};'}
                value={fsSnippetText}
                onChange={(e) => handlePasteFsSnippet(e.target.value)}
                style={{ fontFamily: "monospace", fontSize: "12px" }}
              />
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 8 }}>
              <label>
                apiKey *
                <input
                  placeholder="AIzaSy..."
                  value={fsSyncForm.apiKey}
                  onChange={(e) => setFsSyncForm((prev) => ({ ...prev, apiKey: e.target.value }))}
                />
              </label>
              <label>
                authDomain *
                <input
                  placeholder="your-project.firebaseapp.com"
                  value={fsSyncForm.authDomain}
                  onChange={(e) => setFsSyncForm((prev) => ({ ...prev, authDomain: e.target.value }))}
                />
              </label>
              <label>
                projectId *
                <input
                  placeholder="your-project-id"
                  value={fsSyncForm.projectId}
                  onChange={(e) => setFsSyncForm((prev) => ({ ...prev, projectId: e.target.value }))}
                />
              </label>
              <label>
                appId *
                <input
                  placeholder="1:1234567890:web:..."
                  value={fsSyncForm.appId}
                  onChange={(e) => setFsSyncForm((prev) => ({ ...prev, appId: e.target.value }))}
                />
              </label>
            </div>
            <div className="row-actions">
              <button type="submit" className="action-button secondary-button" disabled={Boolean(busyMode)}>
                {busyMode === "fs_save" ? <Loader small /> : <Database size={15} />}
                {busyMode === "fs_save" ? "Verifying & Saving..." : "Save & Verify Firestore Sync"}
              </button>
            </div>
          </form>
        )}

        <form className="backup-restore-card" onSubmit={handleSaveGoogleOAuth}>
          <div className="restore-header-row">
            <div>
              <strong>Google OAuth Client ID</strong>
              <small>
                Enables Google Sign-In for authorized origins. Origin to authorize:{" "}
                <code>{typeof window !== "undefined" ? window.location.origin : ""}</code>
              </small>
            </div>
          </div>
          <div className="row-actions">
            <input
              style={{ flex: "1 1 320px" }}
              placeholder="123456789012-xxxxxxxxxxxxxxxx.apps.googleusercontent.com"
              value={googleClientId}
              onChange={(e) => setGoogleClientId(e.target.value)}
            />
            <button type="submit" className="action-button secondary-button" disabled={Boolean(busyMode)}>
              {busyMode === "oauth_save" ? <Loader small /> : <KeyRound size={15} />}
              {busyMode === "oauth_save" ? "Saving..." : "Save Google Client ID"}
            </button>
          </div>
        </form>

        {profile?.role === "super_admin" && (
          <div className="backup-restore-card">
            <div className="restore-header-row">
              <div>
                <strong>Backend API: <code>{getConfiguredBackendUrl() || "Same Origin (/api)"}</code></strong>
                <small>
                  Configure or verify the Backend API endpoint used by this frontend.
                </small>
              </div>
              <button
                type="button"
                className="action-button secondary-button"
                onClick={() => {
                  setShowApiConfig((prev) => !prev);
                  setApiMsg({ type: "", text: "" });
                }}
                disabled={Boolean(busyMode)}
              >
                <Server size={15} />
                {showApiConfig ? "Hide API URL" : "Change API URL"}
              </button>
            </div>
            {showApiConfig && (
              <div style={{ display: "grid", gap: 8 }}>
                <input
                  type="url"
                  placeholder="https://api.yourschool.com or http://YOUR_SERVER:4003"
                  value={apiUrlInput}
                  onChange={(e) => {
                    setApiUrlInput(e.target.value);
                    setApiMsg({ type: "", text: "" });
                  }}
                />
                <div className="row-actions">
                  <button
                    type="button"
                    className="primary compact-button"
                    disabled={Boolean(busyMode)}
                    onClick={async () => {
                      setBusyMode("api_url_test");
                      setApiMsg({ type: "", text: "" });
                      try {
                        const res = await testBackendConnection(apiUrlInput.trim(), { persist: true });
                        setApiMsg({
                          type: "success",
                          text: `Connected to ${res.baseUrl || "Same Origin"} (${res.latencyMs}ms).`,
                        });
                        await refreshDbStatus(true);
                      } catch (err) {
                        setApiMsg({
                          type: "error",
                          text: err?.message || "Failed to reach Backend API server.",
                        });
                      } finally {
                        setBusyMode("");
                      }
                    }}
                  >
                    {busyMode === "api_url_test" ? <Loader small /> : <Server size={14} />}
                    {busyMode === "api_url_test" ? "Connecting..." : "Connect Backend API"}
                  </button>
                  {getConfiguredBackendUrl() && (
                    <button
                      type="button"
                      className="action-button secondary-button compact-button"
                      disabled={Boolean(busyMode)}
                      onClick={async () => {
                        setBusyMode("api_url_reset");
                        setApiMsg({ type: "", text: "" });
                        try {
                          setApiUrlInput("");
                          const res = await testBackendConnection("", { persist: true });
                          setApiMsg({ type: "success", text: `Reset to Same Origin (${res.latencyMs}ms).` });
                          await refreshDbStatus(true);
                        } catch (err) {
                          setApiMsg({ type: "error", text: err?.message || "Same-origin /api is unreachable." });
                        } finally {
                          setBusyMode("");
                        }
                      }}
                    >
                      {busyMode === "api_url_reset" && <Loader small />}
                      Use Same Origin
                    </button>
                  )}
                </div>
                {apiMsg.text && (
                  <p className={apiMsg.type === "error" ? "error" : "success"} style={{ margin: 0 }}>
                    {apiMsg.text}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        <GitUpdateCard profile={profile} />

        <div className="neon-tools-row">
          {isSqlLive && (
            <button
              type="button"
              className="action-button secondary-button"
              onClick={handleInitNeonTables}
              disabled={Boolean(busyMode)}
            >
              {busyMode === "neon_init" ? <Loader small /> : <Database size={16} />}
              {busyMode === "neon_init" ? "Verifying tables..." : "Verify Storage Tables (19)"}
            </button>
          )}
          {isSqlLive && isFirebaseReady() && (
            <button
              type="button"
              className="action-button secondary-button"
              onClick={handleMigrateToNeon}
              disabled={Boolean(busyMode)}
            >
              {busyMode === "neon_migrate" ? <Loader small /> : <Upload size={16} />}
              {busyMode === "neon_migrate" ? "Syncing..." : "Sync Cloud Backup Data"}
            </button>
          )}
          <button
            type="button"
            className="action-button secondary-button"
            onClick={() => handleDownloadNeonSql("postgres")}
            disabled={Boolean(busyMode)}
          >
            {busyMode === "neon_sql" ? <Loader small /> : <FileDown size={16} />}
            Download PostgreSQL Schema (.sql)
          </button>
          <button
            type="button"
            className="action-button secondary-button"
            onClick={() => handleDownloadNeonSql("mysql")}
            disabled={Boolean(busyMode)}
          >
            {busyMode === "neon_sql" ? <Loader small /> : <FileDown size={16} />}
            Download MySQL Schema (.sql)
          </button>
          <button
            type="button"
            className="action-button secondary-button"
            onClick={() => handleDownloadNeonSql("sqlite")}
            disabled={Boolean(busyMode)}
          >
            {busyMode === "neon_sql" ? <Loader small /> : <FileDown size={16} />}
            Download SQLite Schema (.sql)
          </button>
          {profile?.role === "super_admin" && !confirmDbSwitch && (
            <button
              type="button"
              className="action-button secondary-button"
              onClick={() => setConfirmDbSwitch(true)}
              disabled={Boolean(busyMode)}
            >
              <Server size={16} />
              Switch Database (Local / Cloud)
            </button>
          )}
          {profile?.role === "super_admin" && confirmDbSwitch && (
            <>
              <button
                type="button"
                className="primary"
                onClick={handleSwitchDatabase}
                disabled={Boolean(busyMode)}
              >
                {busyMode === "db_switch" ? <Loader small /> : <Server size={16} />}
                {busyMode === "db_switch" ? "Opening installer..." : "Confirm Switch Database"}
              </button>
              <button
                type="button"
                className="action-button secondary-button"
                onClick={() => setConfirmDbSwitch(false)}
                disabled={Boolean(busyMode)}
              >
                Cancel
              </button>
            </>
          )}
        </div>
        {confirmDbSwitch && (
          <p className="notice">
            Switching database re-opens the setup wizard on <code>backend/server.ts</code> so you can pick a local
            database (SQLite, MySQL, PostgreSQL) or cloud API (Neon, Supabase, Firebase). Download a ZIP backup above
            first if you want to import existing data into the new database.
          </p>
        )}
        {backupError && <p className="error">{backupError}</p>}
        {backupMessage && <p className="success">{backupMessage}</p>}
        </>
        )}
        {!showDatabaseSection && (backupError || backupMessage) && (
          <>
            {backupError && <p className="error">{backupError}</p>}
            {backupMessage && <p className="success">{backupMessage}</p>}
          </>
        )}
      </div>
    </Panel>
  );
}

export function Admin({
  schools,
  schoolsLoading = false,
  schoolId = "",
  currentSchool = null,
  profile,
  isSuper,
  activeYear = currentAcademicYear(),
  availableYears = [],
  adminTab = "users",
}) {
  const normalizedTab = adminTab === "overview" ? "users" : adminTab;
  const allowedTabs = useMemo(
    () =>
      isSuper
        ? ["users", "approvals", "register", "tokens", "schools", "logs", "whatsapp", "bulksms", "session", "migration", "backup", "database"]
        : ["users", "approvals", "register", "tokens", "schools", "logs"],
    [isSuper],
  );
  const activeTab = allowedTabs.includes(normalizedTab) ? normalizedTab : "users";

  const effectiveSchoolId = isSuper ? (schoolId || "") : (profile.schoolId || "");
  const [showAllSchoolsData, setShowAllSchoolsData] = useState(false);
  const [userSearch, setUserSearch] = useState("");
  const scopeToSchool = Boolean(effectiveSchoolId) && (!isSuper || !showAllSchoolsData);

  const needsUsers = activeTab === "users" || activeTab === "approvals" || activeTab === "register" || activeTab === "tokens" || activeTab === "session";
  const needsLogs = activeTab === "logs";
  const needsWhatsapp = activeTab === "tokens" || activeTab === "register" || activeTab === "whatsapp";

  const userFilters = isSuper ? [] : [["schoolId", "==", profile.schoolId || "__none__"]];
  const logFilters = scopeToSchool
    ? [["schoolId", "==", effectiveSchoolId]]
    : isSuper
      ? []
      : [["schoolId", "==", profile.schoolId || "__none__"]];

  const { items: users, loading: usersLoading, error: usersError } = useCollection("users", userFilters, "email", needsUsers);
  const { items: activityLogs, loading: logsLoading, error: activityLogsError } = useCollection("activityLogs", logFilters, "createdAt", needsLogs);

  const [whatsappSettings, setWhatsappSettings] = useState({
    enabled: true,
    countryCode: "255",
    template: DEFAULT_WHATSAPP_TEMPLATE,
  });
  const [whatsappSnapshotError, setWhatsappSnapshotError] = useState("");
  const [showRegisterSchool, setShowRegisterSchool] = useState(false);
  const [editingSchool, setEditingSchool] = useState(null);
  const [showActivityLogs, setShowActivityLogs] = useState(false);

  const schoolById = useMemo(
    () => new Map(schools.map((item) => [item.id, item])),
    [schools],
  );
  const visibleSchools = useMemo(() => {
    if (!isSuper) return schools.filter((item) => item.id === profile.schoolId);
    if (scopeToSchool) return schools.filter((item) => item.id === effectiveSchoolId);
    return schools;
  }, [isSuper, schools, profile.schoolId, scopeToSchool, effectiveSchoolId]);
  const visibleUsers = useMemo(
    () =>
      users.filter((item) => {
        if (!isSuper && item.role === "super_admin") return false;
        if (scopeToSchool) {
          return item.schoolId === effectiveSchoolId || !item.schoolId;
        }
        return true;
      }),
    [users, isSuper, scopeToSchool, effectiveSchoolId],
  );
  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return visibleUsers;
    return visibleUsers.filter((item) => {
      const sName = schoolById.get(item.schoolId)?.name || "";
      return [item.name, item.email, item.username, item.role, item.status, sName]
        .some((v) => String(v || "").toLowerCase().includes(q));
    });
  }, [visibleUsers, userSearch, schoolById]);
  const pendingOnboardingUsers = useMemo(
    () => visibleUsers.filter((item) => item.status !== "approved"),
    [visibleUsers],
  );
  const reversedLogs = useMemo(
    () => [...activityLogs].reverse(),
    [activityLogs],
  );

  useEffect(() => {
    if (!needsWhatsapp) return undefined;
    const whatsappRef = doc(db, "systemSettings", "whatsapp");
    return onSnapshot(
      whatsappRef,
      (snap) => {
        if (snap.exists()) {
          setWhatsappSettings({
            enabled: snap.data().enabled ?? true,
            countryCode: snap.data().countryCode || "255",
            template: snap.data().template || DEFAULT_WHATSAPP_TEMPLATE,
          });
        }
      },
      (err) => setWhatsappSnapshotError(err.message),
    );
  }, [needsWhatsapp]);

  const showSchoolScopeToggle =
    Boolean(effectiveSchoolId) &&
    isSuper &&
    ["users", "approvals", "tokens", "schools", "logs"].includes(activeTab);

  return (
    <section className="admin-grid">
      {(showSchoolScopeToggle || (isSuper && activeTab === "schools")) && (
        <div className="admin-section-bar full-span">
          {showSchoolScopeToggle ? (
            <label className="checkbox-line" style={{ margin: 0 }}>
              <input
                type="checkbox"
                checked={showAllSchoolsData}
                onChange={(e) => setShowAllSchoolsData(e.target.checked)}
              />
              <span>Show all schools&apos; records (Current: {currentSchool?.name || "Selected school"})</span>
            </label>
          ) : <span />}
          {isSuper && activeTab === "schools" && (
            <div className="row-actions" style={{ flexWrap: "wrap", gap: 8 }}>
              <button className="primary" onClick={() => setShowRegisterSchool(true)}>
                <Building2 size={17} /> Register school
              </button>
            </div>
          )}
        </div>
      )}

      {showRegisterSchool && (
        <RegisterSchoolModal profile={profile} onClose={() => setShowRegisterSchool(false)} />
      )}

      {activeTab === "users" && (
        <Panel
          title={`Users & role management (${filteredUsers.length})`}
          className="full-span"
          actions={(
            <div className="admin-inline-search">
              <Search size={15} />
              <input
                type="search"
                placeholder="Search name, email, role..."
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                aria-label="Search users"
              />
            </div>
          )}
        >
          {usersError && <p className="error">{usersError}</p>}
          {usersLoading && visibleUsers.length === 0 ? (
            <ListSkeleton rows={5} label="Loading staff accounts..." />
          ) : filteredUsers.length === 0 ? (
            <p className="empty-inline">
              {userSearch.trim() ? "No user matches your search." : "No user accounts found for this selection."}
            </p>
          ) : (
            <div className="user-list">
              {filteredUsers.map((item) => (
                <UserApprovalRow key={item.id} user={item} schools={schools} profile={profile} isSuper={isSuper} />
              ))}
            </div>
          )}
        </Panel>
      )}

      {activeTab === "approvals" && (
        <Panel title={`Pending staff approvals (${pendingOnboardingUsers.length})`} className="full-span">
          {usersError && <p className="error">{usersError}</p>}
          {usersLoading && visibleUsers.length === 0 ? (
            <ListSkeleton rows={4} label="Loading pending approvals..." />
          ) : pendingOnboardingUsers.length === 0 ? (
            <p className="empty-inline">All staff accounts are approved. Use Access Tokens to invite new staff members.</p>
          ) : (
            <div className="user-list">
              {pendingOnboardingUsers.map((item) => (
                <UserApprovalRow key={item.id} user={item} schools={schools} profile={profile} isSuper={isSuper} />
              ))}
            </div>
          )}
        </Panel>
      )}

      {activeTab === "register" && (
        <>
          {isSuper && (
            <Panel title="Register new school" className="full-span">
              <RegisterSchoolForm profile={profile} />
            </Panel>
          )}
          <SchoolAccessTokensPanel
            schools={schools}
            schoolId={scopeToSchool ? effectiveSchoolId : ""}
            schoolById={schoolById}
            profile={profile}
            isSuper={isSuper}
            whatsappSettings={whatsappSettings}
          />
          <Panel title="Pending staff registrations & invitations" className="full-span">
            {usersError && <p className="error">{usersError}</p>}
            {usersLoading && pendingOnboardingUsers.length === 0 ? (
              <ListSkeleton rows={3} label="Loading pending staff registrations..." />
            ) : pendingOnboardingUsers.length === 0 ? (
              <p className="empty-inline">No pending staff registrations right now. Generate an access token above for new staff to join after registering.</p>
            ) : (
              <div className="user-list">
                {pendingOnboardingUsers.map((item) => (
                  <UserApprovalRow key={item.id} user={item} schools={schools} profile={profile} isSuper={isSuper} />
                ))}
              </div>
            )}
          </Panel>
        </>
      )}

      {activeTab === "schools" && (
        <Panel title={scopeToSchool && currentSchool?.name ? `School details (${currentSchool.name})` : `Registered schools (${visibleSchools.length})`} className="full-span">
          <DataTable
            loading={schoolsLoading}
            loadingText="Loading schools..."
            columns={["School", "Address", "Phone", "Email", "Logo", "Action"]}
            rows={visibleSchools.map((schoolItem) => [
              schoolItem.name || "-",
              schoolItem.address || "-",
              schoolItem.phone || "-",
              schoolItem.email || "-",
              safeImageUrl(schoolItem.logoURL) ? <img className="table-logo" src={safeImageUrl(schoolItem.logoURL)} alt="" /> : "-",
              <button className="icon-button" onClick={() => setEditingSchool(schoolItem)} title="Edit school details">
                <Pencil size={17} />
              </button>,
            ])}
          />
        </Panel>
      )}
      {editingSchool && (
        <EditSchoolModal
          key={editingSchool.id}
          schoolItem={editingSchool}
          isSuper={isSuper}
          profile={profile}
          onClose={() => setEditingSchool(null)}
        />
      )}

      {activeTab === "tokens" && (
        <>
          <SchoolAccessTokensPanel
            schools={schools}
            schoolId={scopeToSchool ? effectiveSchoolId : ""}
            schoolById={schoolById}
            profile={profile}
            isSuper={isSuper}
            whatsappSettings={whatsappSettings}
          />
          <Panel title={`Pending staff approvals (${pendingOnboardingUsers.length})`} className="full-span">
            {usersError && <p className="error">{usersError}</p>}
            {usersLoading && pendingOnboardingUsers.length === 0 ? (
              <ListSkeleton rows={3} label="Loading pending staff approvals..." />
            ) : pendingOnboardingUsers.length === 0 ? (
              <p className="empty-inline">No pending staff approvals right now. New users who verify a token above appear here for approval.</p>
            ) : (
              <div className="user-list">
                {pendingOnboardingUsers.map((item) => (
                  <UserApprovalRow key={item.id} user={item} schools={schools} profile={profile} isSuper={isSuper} />
                ))}
              </div>
            )}
          </Panel>
        </>
      )}

      {isSuper && activeTab === "whatsapp" && (
        <WhatsappSettingsPanel
          profile={profile}
          settings={whatsappSettings}
          externalError={whatsappSnapshotError}
        />
      )}

      {isSuper && activeTab === "bulksms" && (
        <BulkSmsPanel
          profile={profile}
          schools={schools}
          schoolId={effectiveSchoolId}
          activeYear={activeYear}
          availableYears={availableYears}
        />
      )}

      {isSuper && activeTab === "session" && (
        <SessionSettingsPanel
          profile={profile}
          users={users}
          usersLoading={usersLoading}
          schoolById={schoolById}
        />
      )}

      {activeTab === "logs" && (
        <Panel
          title="Activity logs"
          className="full-span"
          actions={(
            <div className="row-actions">
              <span className="muted" style={{ fontSize: 13 }}>
                {logsLoading && activityLogs.length === 0 ? "Loading logs..." : `${activityLogs.length} records`}
              </span>
              <button className="action-button secondary-button compact-button" onClick={() => setShowActivityLogs(true)}>
                Expand modal
              </button>
            </div>
          )}
        >
          {activityLogsError && <p className="error">{activityLogsError}</p>}
          <DataTable
            loading={logsLoading}
            loadingText="Loading activity logs..."
            columns={["Time", "User", "Action", "School", "IP", "Device", "Location"]}
            items={reversedLogs}
            getSortValue={(item, colIndex) => {
              if (colIndex === 0) return item.createdAt?.toMillis?.() || item.clientTime || "";
              if (colIndex === 1) return item.actorEmail || item.actorName || item.actorUid || "";
              if (colIndex === 2) return item.action || "";
              if (colIndex === 3) return schoolById.get(item.schoolId)?.name || item.schoolId || "";
              if (colIndex === 4) return item.ipAddress || "";
              if (colIndex === 5) return item.device?.platform || item.device?.userAgent || "";
              if (colIndex === 6) return item.location ? `${Number(item.location.latitude).toFixed(5)}, ${Number(item.location.longitude).toFixed(5)}` : "";
              return "";
            }}
            renderRow={(item) => [
              item.createdAt?.toDate?.().toLocaleString() || item.clientTime || "-",
              item.actorEmail || item.actorName || item.actorUid || "-",
              item.action || "-",
              schoolById.get(item.schoolId)?.name || item.schoolId || "-",
              item.ipAddress || "-",
              item.device?.platform || item.device?.userAgent || "-",
              item.location ? `${Number(item.location.latitude).toFixed(5)}, ${Number(item.location.longitude).toFixed(5)}` : "-",
            ]}
          />
        </Panel>
      )}

      {isSuper && (activeTab === "migration" || activeTab === "backup" || activeTab === "database") && (
        <SuperAdminBackupPanel
          schools={schools}
          schoolId={effectiveSchoolId}
          currentSchool={currentSchool}
          users={users}
          activityLogs={activityLogs}
          profile={profile}
          activeYear={activeYear}
          availableYears={availableYears}
          section={activeTab}
        />
      )}

      {showActivityLogs && (
        <Modal title="Activity logs" onClose={() => setShowActivityLogs(false)}>
          {activityLogsError && <p className="error">{activityLogsError}</p>}
          <DataTable
            loading={logsLoading}
            loadingText="Loading activity logs..."
            columns={["Time", "User", "Action", "School", "IP", "Device", "Location"]}
            items={reversedLogs}
            getSortValue={(item, colIndex) => {
              if (colIndex === 0) return item.createdAt?.toMillis?.() || item.clientTime || "";
              if (colIndex === 1) return item.actorEmail || item.actorName || item.actorUid || "";
              if (colIndex === 2) return item.action || "";
              if (colIndex === 3) return schoolById.get(item.schoolId)?.name || item.schoolId || "";
              if (colIndex === 4) return item.ipAddress || "";
              if (colIndex === 5) return item.device?.platform || item.device?.userAgent || "";
              if (colIndex === 6) return item.location ? `${Number(item.location.latitude).toFixed(5)}, ${Number(item.location.longitude).toFixed(5)}` : "";
              return "";
            }}
            renderRow={(item) => [
              item.createdAt?.toDate?.().toLocaleString() || item.clientTime || "-",
              item.actorEmail || item.actorName || item.actorUid || "-",
              item.action || "-",
              schoolById.get(item.schoolId)?.name || item.schoolId || "-",
              item.ipAddress || "-",
              item.device?.platform || item.device?.userAgent || "-",
              item.location ? `${Number(item.location.latitude).toFixed(5)}, ${Number(item.location.longitude).toFixed(5)}` : "-",
            ]}
          />
        </Modal>
      )}
    </section>
  );
}

export function UserApprovalRow({ user, schools, profile, isSuper }) {
  const [role, setRole] = useState(user.role || "staff");
  const [schoolId, setSchoolId] = useState(user.schoolId || "");
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState("");
  const roleOptions = isSuper ? superRoleOptions : schoolRoleOptions;
  const canSave = isSuper
    ? role && (role === "super_admin" || schoolId)
    : user.status === "token_verified" && schoolId === profile.schoolId && schoolRoleOptions.includes(role);
  const schoolName = schools.find((school) => school.id === user.schoolId)?.name;
  const selfDocId = String(profile?.docId || profile?.uid || "").trim();
  const selfUid = String(profile?.uid || "").trim();
  const isSelfUser = Boolean(
    (user.id && (user.id === selfDocId || user.id === selfUid)) ||
    (user.uid && (user.uid === selfDocId || user.uid === selfUid)),
  );
  const canDeleteUser = Boolean(isSuper && !isSelfUser);

  useEffect(() => {
    setRole(user.role || "staff");
    setSchoolId(isSuper ? user.schoolId || "" : profile.schoolId || "");
  }, [isSuper, profile.schoolId, user.id, user.role, user.schoolId]);

  async function approveUser() {
    setError("");
    setBusy(true);
    try {
      await updateDoc(doc(db, "users", user.id), {
        status: "approved",
        schoolId: role === "super_admin" ? null : schoolId,
        role,
        tokenDeadlineAt: null,
        approvedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: user.status === "approved" ? "users.role_updated" : "users.approved",
        actor: profile,
        schoolId: role === "super_admin" ? null : schoolId,
        entity: "users",
        entityId: user.id,
        details: { targetEmail: user.email, role, previousRole: user.role || "", previousStatus: user.status || "" },
      });
    } catch (err) {
      setError(err.message || "Failed to approve user.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDeleteUser() {
    if (!canDeleteUser || deleting) return;
    setError("");
    setDeleting(true);
    try {
      await deleteUserAccountApi(user.id);
      recordActivity({
        action: "users.deleted",
        actor: profile,
        schoolId: user.schoolId || null,
        entity: "users",
        entityId: user.id,
        details: { targetEmail: user.email || "", targetName: user.name || "", targetRole: user.role || "" },
      });
      setConfirmDeleteOpen(false);
    } catch (err) {
      setError(err?.message || "Failed to delete user account.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <article className="user-row">
      <div className="user-summary">
        <div className="user-title-row">
          <strong>{user.name || user.email}</strong>
          <span className={`status-pill status-${user.status || "unknown"}`}>{user.status || "unknown"}</span>
          {isSelfUser && <span className="status-pill status-approved">You</span>}
        </div>
        <span>{user.email}</span>
        <div className="user-meta">
          <span>{roleLabel(user.role || "staff")}</span>
          {user.tokenCode && <span>Token: {user.tokenCode}</span>}
          {(user.status === "approved" && schoolName) && <span>{schoolName}</span>}
        </div>
        {user.status === "pending_token" && <p className="row-note">Waiting for this user to enter a token.</p>}
        {user.status === "token_verified" && <p className="row-note">Token verified. Ready for admin approval.</p>}
        {error && <p className="error">{error}</p>}
      </div>
      <div className="approval-controls">
        <label>Role
          <select value={role} onChange={(e) => setRole(e.target.value)} disabled={!isSuper && user.status === "approved"}>
            {roleOptions.map((option) => <option key={option} value={option}>{roleLabel(option)}</option>)}
          </select>
        </label>
        {isSuper ? (
          <label>School
            <select value={schoolId} onChange={(e) => setSchoolId(e.target.value)}>
              <option value="">Assign school</option>
              {schools.map((school) => <option key={school.id} value={school.id}>{school.name}</option>)}
            </select>
          </label>
        ) : (
          <label>School
            <input value={schools.find((school) => school.id === profile.schoolId)?.name || "Assigned school"} disabled />
          </label>
        )}
        <div className="row-actions" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className="primary" onClick={approveUser} disabled={!canSave || busy || deleting || (!isSuper && user.status === "approved")}>
            {busy ? <Loader small /> : user.status === "approved" ? "Save user" : "Approve user"}
          </button>
          {canDeleteUser && (
            <button
              type="button"
              className="action-button danger-button"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={busy || deleting}
              title={`Delete user ${user.name || user.email}`}
            >
              {deleting ? <Loader small /> : <Trash2 size={15} />}
              Delete User
            </button>
          )}
        </div>
      </div>

      {confirmDeleteOpen && (
        <Modal title="Confirm Delete User" onClose={() => !deleting && setConfirmDeleteOpen(false)}>
          <div className="form-stack">
            <p className="notice" style={{ marginBottom: 4 }}>
              Are you sure you want to permanently delete <strong>{user.name || user.email}</strong> ({user.email}) —{" "}
              <strong>{roleLabel(user.role || "staff")}</strong>? This action removes their access immediately and cannot be undone.
            </p>
            {error && <p className="error">{error}</p>}
            <div className="modal-actions">
              <button
                type="button"
                className="action-button secondary-button"
                onClick={() => setConfirmDeleteOpen(false)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="action-button danger-button"
                onClick={handleConfirmDeleteUser}
                disabled={deleting}
              >
                {deleting ? <Loader small /> : <Trash2 size={15} />}
                {deleting ? "Deleting..." : "Confirm Delete User"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </article>
  );
}

