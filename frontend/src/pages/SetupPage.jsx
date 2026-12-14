import React, { useEffect, useMemo, useState } from "react";
import { ArrowRight, ChevronDown, ChevronRight, Copy, Plus, Route } from "lucide-react";
import { addDoc, collection, db, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, updateDoc, where, writeBatch } from "../services/dbClient";
import { Loader, Modal, Panel, DataTable, ConfirmActionModal } from "../components/UiPrimitives";
import {
  money,
  monthOptions,
  makeSessionId,
  capitalizeEach,
  recordActivity,
  useCollection,
  classOrderValue,
  classDisplayId,
  classOptionLabel,
  routeNumberLabel,
  schoolRoutesForYear,
  nextRouteNumberMeta,
  feeRequiresRoute,
  feeIsOptional,
  copySchoolSetupBetweenYears,
  sameClassByIdOrName,
  isActiveStudent,
  termName,
  defaultFeePaymentPeriods,
  periodMonthLocked,
  periodOrderError,
  normalizeCsvKey,
  useScoped,
} from "../utils/appHelpers";

export function SetupTransferModal({
  year,
  schoolId,
  schools,
  currentSchool,
  transferTargetSchools,
  classes,
  orderedClasses,
  feeNames,
  feeTypes,
  bankAccounts,
  profile,
  onSuccess,
  onClose,
}) {
  const [targetSchoolId, setTargetSchoolId] = useState(() => transferTargetSchools[0]?.id || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    if (!schoolId) {
      setError("Select source school first.");
      return;
    }
    if (!targetSchoolId || targetSchoolId === schoolId) {
      setError("Select another destination school.");
      return;
    }
    const fallbackRoutes = schoolRoutesForYear(currentSchool || schools.find((item) => item.id === schoolId), year);
    if (!classes.length && !feeNames.length && !feeTypes.length && !bankAccounts.length && !fallbackRoutes.length) {
      setError("No setup found to transfer.");
      return;
    }

    setBusy(true);
    try {
      const [
        targetClassesSnap,
        targetFeeNamesSnap,
        targetBankAccountsSnap,
        targetFeeTypesSnap,
      ] = await Promise.all([
        getDocs(query(collection(db, "classes"), where("schoolId", "==", targetSchoolId), where("year", "==", Number(year)))),
        getDocs(query(collection(db, "feeNames"), where("schoolId", "==", targetSchoolId), where("year", "==", Number(year)))),
        getDocs(query(collection(db, "bankAccounts"), where("schoolId", "==", targetSchoolId))),
        getDocs(query(collection(db, "feeTypes"), where("schoolId", "==", targetSchoolId), where("year", "==", Number(year)))),
      ]);
      const targetClasses = targetClassesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
      const targetFeeNames = targetFeeNamesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
      const targetBankAccounts = targetBankAccountsSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
      const targetFeeTypes = targetFeeTypesSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
      const targetClassByName = new Map(targetClasses.map((item) => [normalizeCsvKey(item.name), item]));
      const targetFeeNameByName = new Map(targetFeeNames.map((item) => [normalizeCsvKey(item.name), item]));
      const targetBankByFeeName = new Map(targetBankAccounts.map((item) => [item.feeNameId, item]));
      const targetFeeTypeKeys = new Set(targetFeeTypes.map((item) => `${item.classId}|${item.feeNameId}`));

      let batch = writeBatch(db);
      let batchWrites = 0;
      const commitIfNeeded = async (force = false) => {
        if (!batchWrites || (!force && batchWrites < 430)) return;
        await batch.commit();
        batch = writeBatch(db);
        batchWrites = 0;
      };

      const feeNameIdMap = new Map();
      let copiedFeeNames = 0;
      for (const feeNameItem of feeNames) {
        const key = normalizeCsvKey(feeNameItem.name);
        const existing = targetFeeNameByName.get(key);
        if (existing) {
          feeNameIdMap.set(feeNameItem.id, existing.id);
          continue;
        }
        const ref = doc(collection(db, "feeNames"));
        feeNameIdMap.set(feeNameItem.id, ref.id);
        targetFeeNameByName.set(key, { ...feeNameItem, id: ref.id });
        const { id, createdAt, updatedAt, ...data } = feeNameItem;
        batch.set(ref, {
          ...data,
          schoolId: targetSchoolId,
          year: Number(year),
          copiedFromSchoolId: schoolId,
          copiedFromId: id,
          createdAt: serverTimestamp(),
        });
        batchWrites += 1;
        copiedFeeNames += 1;
        await commitIfNeeded();
      }

      const bankAccountIdMap = new Map();
      let copiedBankAccounts = 0;
      for (const account of bankAccounts) {
        const targetFeeNameId = feeNameIdMap.get(account.feeNameId);
        if (!targetFeeNameId) continue;
        const existing = targetBankByFeeName.get(targetFeeNameId);
        if (existing) {
          bankAccountIdMap.set(account.id, existing.id);
          continue;
        }
        const ref = doc(collection(db, "bankAccounts"));
        bankAccountIdMap.set(account.id, ref.id);
        targetBankByFeeName.set(targetFeeNameId, { ...account, id: ref.id, feeNameId: targetFeeNameId });
        const targetFeeName = [...targetFeeNameByName.values()].find((item) => item.id === targetFeeNameId);
        const { id, createdAt, updatedAt, ...data } = account;
        batch.set(ref, {
          ...data,
          schoolId: targetSchoolId,
          feeNameId: targetFeeNameId,
          feeName: targetFeeName?.name || account.feeName || "",
          copiedFromSchoolId: schoolId,
          copiedFromId: id,
          createdAt: serverTimestamp(),
        });
        batchWrites += 1;
        copiedBankAccounts += 1;
        await commitIfNeeded();
      }

      const classIdMap = new Map();
      let copiedClasses = 0;
      for (const classItem of orderedClasses) {
        const key = normalizeCsvKey(classItem.name);
        const existing = targetClassByName.get(key);
        if (existing) {
          classIdMap.set(classItem.id, existing.id);
          continue;
        }
        const ref = doc(collection(db, "classes"));
        classIdMap.set(classItem.id, ref.id);
        targetClassByName.set(key, { ...classItem, id: ref.id });
        const { id, createdAt, updatedAt, ...data } = classItem;
        batch.set(ref, {
          ...data,
          schoolId: targetSchoolId,
          year: Number(year),
          copiedFromSchoolId: schoolId,
          copiedFromId: id,
          createdAt: serverTimestamp(),
        });
        batchWrites += 1;
        copiedClasses += 1;
        await commitIfNeeded();
      }

      let copiedFeeTypes = 0;
      for (const feeType of feeTypes) {
        const targetClassId = classIdMap.get(feeType.classId);
        const targetFeeNameId = feeNameIdMap.get(feeType.feeNameId);
        if (!targetClassId || !targetFeeNameId) continue;
        const key = `${targetClassId}|${targetFeeNameId}`;
        if (targetFeeTypeKeys.has(key)) continue;
        const ref = doc(collection(db, "feeTypes"));
        const targetClass = [...targetClassByName.values()].find((item) => item.id === targetClassId);
        const targetFeeName = [...targetFeeNameByName.values()].find((item) => item.id === targetFeeNameId);
        const targetBankAccount = targetBankByFeeName.get(targetFeeNameId);
        const { id, createdAt, updatedAt, ...data } = feeType;
        batch.set(ref, {
          ...data,
          schoolId: targetSchoolId,
          year: Number(year),
          classId: targetClassId,
          className: targetClass?.name || feeType.className || "",
          classCode: targetClass?.classCode || feeType.classCode || "",
          classIndex: targetClass?.classIndex ?? feeType.classIndex ?? "",
          feeNameId: targetFeeNameId,
          name: targetFeeName?.name || feeType.name || "",
          assignRoutes: Boolean(targetFeeName?.assignRoutes ?? feeType.assignRoutes),
          isOptional: Boolean(targetFeeName?.isOptional ?? feeType.isOptional),
          amount: Number(targetFeeName?.amount ?? feeType.amount ?? 0),
          bankAccountId: targetBankAccount?.id || "",
          bankAccountName: targetBankAccount?.accountName || feeType.bankAccountName || "",
          bankAccountNo: targetBankAccount?.accountNo || feeType.bankAccountNo || "",
          bankName: targetBankAccount?.bankName || feeType.bankName || "",
          copiedFromSchoolId: schoolId,
          copiedFromId: id,
          createdAt: serverTimestamp(),
        });
        targetFeeTypeKeys.add(key);
        batchWrites += 1;
        copiedFeeTypes += 1;
        await commitIfNeeded();
      }

      await commitIfNeeded(true);
      const sourceSchoolSnap = await getDoc(doc(db, "schools", schoolId));
      const sourceSchoolObj = sourceSchoolSnap.exists()
        ? { id: sourceSchoolSnap.id, ...sourceSchoolSnap.data() }
        : (currentSchool || schools.find((item) => item.id === schoolId));
      const sourceRoutes = schoolRoutesForYear(sourceSchoolObj, year);
      let copiedRoutesCount = 0;
      if (sourceRoutes.length > 0) {
        const targetSchoolSnap = await getDoc(doc(db, "schools", targetSchoolId));
        const targetRoutesByYear = { ...(targetSchoolSnap.data()?.routesByYear || {}) };
        const existingTargetRoutes = Array.isArray(targetRoutesByYear[String(year)]) ? targetRoutesByYear[String(year)] : [];
        const existingKeys = new Set(existingTargetRoutes.map((r) => normalizeCsvKey(r.name)));
        const existingCopiedIds = new Set(existingTargetRoutes.map((r) => r.copiedFromRouteId).filter(Boolean));
        let nextIndex = nextRouteNumberMeta(existingTargetRoutes).routeIndex;
        const addedRoutes = [];
        sourceRoutes.forEach((route) => {
          if (existingKeys.has(normalizeCsvKey(route.name)) || existingCopiedIds.has(route.id)) return;
          addedRoutes.push({
            id: makeSessionId(),
            routeIndex: nextIndex,
            routeCode: routeNumberLabel(nextIndex),
            name: route.name,
            year: Number(year),
            copiedFromSchoolId: schoolId,
            copiedFromRouteId: route.id,
            createdAt: Date.now(),
          });
          existingKeys.add(normalizeCsvKey(route.name));
          existingCopiedIds.add(route.id);
          nextIndex += 1;
        });
        copiedRoutesCount = addedRoutes.length;
        if (addedRoutes.length > 0) {
          targetRoutesByYear[String(year)] = [...existingTargetRoutes, ...addedRoutes];
          await updateDoc(doc(db, "schools", targetSchoolId), {
            routesByYear: targetRoutesByYear,
            updatedAt: serverTimestamp(),
          });
        }
      }
      const sourceSchoolName = sourceSchoolObj?.name || "source school";
      const targetSchoolName = schools.find((item) => item.id === targetSchoolId)?.name || "destination school";
      recordActivity({
        action: "setup.transferred_to_school",
        actor: profile,
        schoolId,
        entity: "setup",
        details: {
          fromSchoolId: schoolId,
          toSchoolId: targetSchoolId,
          year: Number(year),
          copiedFeeNames,
          copiedBankAccounts,
          copiedClasses,
          copiedFeeTypes,
          copiedRoutes: copiedRoutesCount,
        },
      });
      onSuccess(`Transferred setup from ${sourceSchoolName} to ${targetSchoolName}: ${copiedFeeNames} fees, ${copiedBankAccounts} bank accounts, ${copiedClasses} classes, ${copiedFeeTypes} fee types, ${copiedRoutesCount} routes.`);
    } catch (err) {
      setError(err?.message || "Setup transfer failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Transfer setup - ${year}`} onClose={onClose}>
      <form className="form-stack" onSubmit={handleSubmit}>
        <label>Destination school
          <select required value={targetSchoolId} onChange={(event) => setTargetSchoolId(event.target.value)}>
            <option value="">Select school</option>
            {transferTargetSchools.map((school) => (
              <option value={school.id} key={school.id}>{school.name}</option>
            ))}
          </select>
        </label>
        <p className="empty-inline">This copies fee names, bank accounts, classes, routes, and configured fee types for {year}. Students and payments are not copied.</p>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={!targetSchoolId || busy}>
          {busy ? <Loader small /> : <ArrowRight size={17} />} Transfer setup
        </button>
      </form>
    </Modal>
  );
}

export function SetupRoutesModal({ schoolId, year, profile, currentSchool, students = [], onClose }) {
  const routes = useMemo(() => schoolRoutesForYear(currentSchool, year), [currentSchool, year]);
  const nextMeta = useMemo(() => nextRouteNumberMeta(routes), [routes]);
  const [routeName, setRouteName] = useState("");
  const [editingRoute, setEditingRoute] = useState(null);
  const [expanded, setExpanded] = useState(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [error, setError] = useState("");
  const [editError, setEditError] = useState("");
  const [saving, setSaving] = useState(false);

  const studentCountByRouteId = useMemo(() => {
    const map = new Map();
    students.forEach((student) => {
      if (isActiveStudent(student) && student.routeId) {
        map.set(student.routeId, (map.get(student.routeId) || 0) + 1);
      }
    });
    return map;
  }, [students]);

  async function addRoute(event) {
    event.preventDefault();
    const cleanName = capitalizeEach(routeName).trim();
    if (!cleanName) {
      setError("Enter route name.");
      return;
    }
    if (routes.some((item) => item.name.trim().toLowerCase() === cleanName.toLowerCase())) {
      setError("A route with this name already exists.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const nextRoute = {
        id: makeSessionId(),
        routeIndex: nextMeta.routeIndex,
        routeCode: nextMeta.routeCode,
        name: cleanName,
        year: Number(year),
        createdAt: Date.now(),
      };
      const nextRoutesByYear = {
        ...(currentSchool?.routesByYear || {}),
        [String(year)]: [...routes, nextRoute],
      };
      await updateDoc(doc(db, "schools", schoolId), {
        routesByYear: nextRoutesByYear,
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: "routes.created",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: { routeCode: nextRoute.routeCode, name: cleanName, year: Number(year) },
      });
      setRouteName("");
    } catch (err) {
      setError(err?.message || "Failed to save route.");
    } finally {
      setSaving(false);
    }
  }

  async function saveRouteEdit() {
    if (!editingRoute) return;
    const cleanName = capitalizeEach(editingRoute.name).trim();
    if (!cleanName) {
      setEditError("Enter route name.");
      return;
    }
    if (routes.some((item) => item.id !== editingRoute.id && item.name.trim().toLowerCase() === cleanName.toLowerCase())) {
      setEditError("A route with this name already exists.");
      return;
    }
    setSaving(true);
    setEditError("");
    try {
      const updatedList = routes.map((item) => item.id === editingRoute.id ? { ...item, name: cleanName } : item);
      const nextRoutesByYear = {
        ...(currentSchool?.routesByYear || {}),
        [String(year)]: updatedList,
      };
      await updateDoc(doc(db, "schools", schoolId), {
        routesByYear: nextRoutesByYear,
        updatedAt: serverTimestamp(),
      });
      const affectedStudents = students.filter((student) => student.routeId === editingRoute.id);
      for (let i = 0; i < affectedStudents.length; i += 450) {
        const batch = writeBatch(db);
        affectedStudents.slice(i, i + 450).forEach((student) => {
          batch.update(doc(db, "students", student.id), {
            routeCode: editingRoute.routeCode,
            routeName: cleanName,
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      recordActivity({
        action: "routes.updated",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: { routeId: editingRoute.id, routeCode: editingRoute.routeCode, name: cleanName, year: Number(year) },
      });
      setEditingRoute(null);
    } catch (err) {
      setEditError(err?.message || "Failed to update route.");
    } finally {
      setSaving(false);
    }
  }

  function requestDeleteRoute(routeItem) {
    const count = studentCountByRouteId.get(routeItem.id) || 0;
    if (count > 0) {
      setEditError(`${routeItem.routeCode} (${routeItem.name}) is assigned to ${count} student(s), so can't be deleted.`);
      setEditingRoute({ ...routeItem });
      return;
    }
    setConfirmDeleteId(routeItem.id);
  }

  async function confirmDeleteRoute(routeItem) {
    setSaving(true);
    try {
      const updatedList = routes.filter((item) => item.id !== routeItem.id);
      const nextRoutesByYear = {
        ...(currentSchool?.routesByYear || {}),
        [String(year)]: updatedList,
      };
      await updateDoc(doc(db, "schools", schoolId), {
        routesByYear: nextRoutesByYear,
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: "routes.deleted",
        actor: profile,
        schoolId,
        entity: "schools",
        entityId: schoolId,
        details: { routeId: routeItem.id, routeCode: routeItem.routeCode, name: routeItem.name, year: Number(year) },
      });
      setConfirmDeleteId("");
      setEditingRoute(null);
      setEditError("");
    } catch (err) {
      setEditError(err?.message || "Failed to delete route.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Manage routes - ${year}`} onClose={onClose}>
      <form onSubmit={addRoute} className="form-stack">
        <label>
          Route #
          <input value={nextMeta.routeCode} readOnly disabled />
        </label>
        <label>
          Route name
          <input
            required
            placeholder="e.g. Kimara - Mbezi"
            value={routeName}
            onChange={(e) => {
              setError("");
              setRouteName(capitalizeEach(e.target.value));
            }}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary setup-submit-button" disabled={!schoolId || saving}>
          {saving ? <Loader small /> : <Plus size={17} />} Add route
        </button>
      </form>
      <div className="setup-fold-area">
        <button type="button" className="setup-fold-trigger" onClick={() => setExpanded((value) => !value)}>
          <span>{expanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />} Saved routes</span>
          <strong>{routes.length}</strong>
        </button>
        {expanded && (
          <div className="setup-inline-list">
            {routes.length === 0 ? <p className="empty-inline">No routes yet</p> : routes.map((item) => {
              const isEditing = editingRoute?.id === item.id;
              const assignedCount = studentCountByRouteId.get(item.id) || 0;
              return (
                <div className="setup-list-row" key={item.id}>
                  <strong>{item.routeCode}</strong>
                  {isEditing ? (
                    <input
                      required
                      value={editingRoute.name}
                      onChange={(e) => {
                        setEditError("");
                        setEditingRoute({ ...editingRoute, name: capitalizeEach(e.target.value) });
                      }}
                    />
                  ) : (
                    <span>{item.name} ({assignedCount} students)</span>
                  )}
                  <div className="row-actions">
                    {isEditing ? (
                      <>
                        <button type="button" className="primary action-button compact-button" onClick={saveRouteEdit} disabled={saving}>{saving ? <Loader small /> : null} Save</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setEditingRoute(null);
                          setEditError("");
                        }}>Cancel</button>
                      </>
                    ) : confirmDeleteId === item.id ? (
                      <>
                        <button type="button" className="action-button danger-button compact-button" onClick={() => confirmDeleteRoute(item)} disabled={saving}>{saving ? <Loader small /> : null} Confirm</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => setConfirmDeleteId("")}>No</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setEditError("");
                          setConfirmDeleteId("");
                          setEditingRoute({ ...item });
                        }}>Edit</button>
                        <button type="button" className="action-button danger-button compact-button" onClick={() => requestDeleteRoute(item)}>Delete</button>
                      </>
                    )}
                  </div>
                  {isEditing && editError && <p className="error full-span">{editError}</p>}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function SetupFeesModal({ schoolId, year, profile, feeNames, feeTypes, bankAccounts, onClose }) {
  const [feeName, setFeeName] = useState({ name: "", amount: "", periodCount: 1, periods: defaultFeePaymentPeriods(1), assignRoutes: false, isOptional: false });
  const [editingFeeName, setEditingFeeName] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!expanded) return undefined;
    function closeExpandedSection(event) {
      if (!event.target.closest(".setup-fold-area")) {
        setExpanded(false);
      }
    }
    document.addEventListener("mousedown", closeExpandedSection);
    return () => document.removeEventListener("mousedown", closeExpandedSection);
  }, [expanded]);

  function feePeriodAllocated() {
    return (feeName.periods || []).reduce((sum, period) => sum + Number(period.amount || 0), 0);
  }

  function feePeriodAllocatedExcluding(periodIndex) {
    return (feeName.periods || []).reduce((sum, period, index) => index === periodIndex ? sum : sum + Number(period.amount || 0), 0);
  }

  function feePeriodRemainingForInput(periodIndex) {
    return Math.max(Number(feeName.amount || 0) - feePeriodAllocatedExcluding(periodIndex), 0);
  }

  function feePeriodsBalanced() {
    return Number(feeName.amount || 0) > 0 && feePeriodAllocated() === Number(feeName.amount || 0);
  }

  function changeFeePeriodCount(count) {
    setError("");
    setFeeName((current) => ({ ...current, periodCount: Number(count), periods: defaultFeePaymentPeriods(Number(count)) }));
  }

  function toggleFeePeriodMonth(periodIndex, month) {
    const period = feeName.periods?.[periodIndex];
    const isSelected = period?.months.includes(month);
    if (!isSelected && periodMonthLocked(feeName.periods || [], month, periodIndex)) return;
    setError("");
    setFeeName((current) => ({
      ...current,
      periods: current.periods.map((item, index) => {
        if (index !== periodIndex) return item;
        const hasMonth = item.months.includes(month);
        return {
          ...item,
          months: hasMonth
            ? item.months.filter((m) => m !== month)
            : [...item.months, month].sort((a, b) => monthOptions.indexOf(a) - monthOptions.indexOf(b)),
        };
      }),
    }));
  }

  function setFeePeriodAmount(periodIndex, value) {
    setError("");
    const numericValue = Number(value || 0);
    const maxValue = feePeriodRemainingForInput(periodIndex);
    const nextValue = value === "" ? "" : String(Math.min(Math.max(numericValue, 0), maxValue));
    setFeeName((current) => ({
      ...current,
      periods: current.periods.map((period, index) => index === periodIndex ? { ...period, amount: nextValue } : period),
    }));
  }

  function feeNamePeriodsForEdit(item) {
    if (Array.isArray(item?.paymentPeriods) && item.paymentPeriods.length) {
      return item.paymentPeriods.map((period, index) => ({
        id: period.id || `period-${index + 1}`,
        name: termName(period, index),
        months: Array.isArray(period.months) ? period.months.filter((month) => monthOptions.includes(month)) : [],
        amount: period.amount === undefined ? "" : String(period.amount),
      }));
    }
    return defaultFeePaymentPeriods(item?.periodCount || 1);
  }

  function editingFeeAllocated() {
    return (editingFeeName?.periods || []).reduce((sum, period) => sum + Number(period.amount || 0), 0);
  }

  function editingFeeAllocatedExcluding(periodIndex) {
    return (editingFeeName?.periods || []).reduce((sum, period, index) => index === periodIndex ? sum : sum + Number(period.amount || 0), 0);
  }

  function editingFeeRemainingForInput(periodIndex) {
    return Math.max(Number(editingFeeName?.amount || 0) - editingFeeAllocatedExcluding(periodIndex), 0);
  }

  function editingFeePeriodsBalanced() {
    return Number(editingFeeName?.amount || 0) > 0 && editingFeeAllocated() === Number(editingFeeName.amount || 0);
  }

  function changeEditingFeePeriodCount(count) {
    setError("");
    setEditingFeeName((current) => ({ ...current, periodCount: Number(count), periods: defaultFeePaymentPeriods(Number(count)) }));
  }

  function toggleEditingFeePeriodMonth(periodIndex, month) {
    const periods = editingFeeName?.periods || [];
    const period = periods[periodIndex];
    const isSelected = period?.months.includes(month);
    if (!isSelected && periodMonthLocked(periods, month, periodIndex)) return;
    setError("");
    setEditingFeeName((current) => ({
      ...current,
      periods: current.periods.map((item, index) => {
        if (index !== periodIndex) return item;
        const hasMonth = item.months.includes(month);
        return {
          ...item,
          months: hasMonth
            ? item.months.filter((m) => m !== month)
            : [...item.months, month].sort((a, b) => monthOptions.indexOf(a) - monthOptions.indexOf(b)),
        };
      }),
    }));
  }

  function setEditingFeePeriodAmount(periodIndex, value) {
    setError("");
    const numericValue = Number(value || 0);
    const maxValue = editingFeeRemainingForInput(periodIndex);
    const nextValue = value === "" ? "" : String(Math.min(Math.max(numericValue, 0), maxValue));
    setEditingFeeName((current) => ({
      ...current,
      periods: current.periods.map((period, index) => index === periodIndex ? { ...period, amount: nextValue } : period),
    }));
  }

  async function addFeeName(event) {
    event.preventDefault();
    const cleanFeeName = feeName.name.trim();
    const feeNameAmount = Number(feeName.amount);
    if (!feeNameAmount || feeNameAmount <= 0) {
      setError("Enter fee amount.");
      return;
    }
    const emptyPeriod = feeName.periods.find((period) => period.months.length === 0);
    if (emptyPeriod) {
      const emptyIndex = feeName.periods.findIndex((period) => period.id === emptyPeriod.id);
      setError(`${termName(emptyPeriod, emptyIndex >= 0 ? emptyIndex : 0)} must have at least one month.`);
      return;
    }
    const orderError = periodOrderError(feeName.periods);
    if (orderError) {
      setError(orderError);
      return;
    }
    if (!feePeriodsBalanced()) {
      setError("Fee terms must balance before saving.");
      return;
    }
    setSaving(true);
    try {
      const paymentPeriods = feeName.periods.map((period, index) => ({
        id: period.id || `period-${index + 1}`,
        name: termName(period, index),
        months: monthOptions.filter((month) => period.months.includes(month)),
        amount: Number(period.amount || 0),
      }));
      const docRef = await addDoc(collection(db, "feeNames"), {
        name: cleanFeeName,
        amount: feeNameAmount,
        assignRoutes: Boolean(feeName.assignRoutes),
        isOptional: Boolean(feeName.isOptional),
        periodCount: Number(feeName.periodCount || paymentPeriods.length),
        paymentPeriods,
        schoolId,
        year: Number(year),
        createdAt: serverTimestamp(),
      });
      recordActivity({
        action: "fee_names.created",
        actor: profile,
        schoolId,
        entity: "feeNames",
        entityId: docRef.id,
        details: {
          name: cleanFeeName,
          amount: feeNameAmount,
          assignRoutes: Boolean(feeName.assignRoutes),
          isOptional: Boolean(feeName.isOptional),
          year: Number(year),
        },
      });
      setFeeName({ name: "", amount: "", periodCount: 1, periods: defaultFeePaymentPeriods(1), assignRoutes: false, isOptional: false });
      setError("");
    } finally {
      setSaving(false);
    }
  }

  async function saveFeeNameEdit() {
    const cleanFeeName = editingFeeName.name.trim();
    if (!cleanFeeName) {
      setError("Enter fee name.");
      return;
    }
    const feeNameAmount = Number(editingFeeName.amount);
    const emptyPeriod = editingFeeName.periods.find((period) => period.months.length === 0);
    if (emptyPeriod) {
      const emptyIndex = editingFeeName.periods.findIndex((period) => period.id === emptyPeriod.id);
      setError(`${termName(emptyPeriod, emptyIndex >= 0 ? emptyIndex : 0)} must have at least one month.`);
      return;
    }
    const orderError = periodOrderError(editingFeeName.periods);
    if (orderError) {
      setError(orderError);
      return;
    }
    if (!editingFeePeriodsBalanced()) {
      setError("Fee terms must balance before saving.");
      return;
    }
    setSaving(true);
    try {
      const paymentPeriods = editingFeeName.periods.map((period, index) => ({
        id: period.id || `period-${index + 1}`,
        name: termName(period, index),
        months: monthOptions.filter((month) => period.months.includes(month)),
        amount: Number(period.amount || 0),
      }));
      const batch = writeBatch(db);
      batch.update(doc(db, "feeNames", editingFeeName.id), {
        name: cleanFeeName,
        amount: feeNameAmount,
        assignRoutes: Boolean(editingFeeName.assignRoutes),
        isOptional: Boolean(editingFeeName.isOptional),
        periodCount: Number(editingFeeName.periodCount || paymentPeriods.length),
        paymentPeriods,
        updatedAt: serverTimestamp(),
      });
      feeTypes.filter((item) => item.feeNameId === editingFeeName.id).forEach((item) => {
        batch.update(doc(db, "feeTypes", item.id), {
          name: cleanFeeName,
          amount: feeNameAmount,
          assignRoutes: Boolean(editingFeeName.assignRoutes),
          isOptional: Boolean(editingFeeName.isOptional),
          updatedAt: serverTimestamp(),
        });
      });
      bankAccounts.filter((item) => item.feeNameId === editingFeeName.id).forEach((item) => {
        batch.update(doc(db, "bankAccounts", item.id), {
          feeName: cleanFeeName,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      recordActivity({
        action: "fee_names.updated",
        actor: profile,
        schoolId,
        entity: "feeNames",
        entityId: editingFeeName.id,
        details: { name: cleanFeeName, amount: feeNameAmount, isOptional: Boolean(editingFeeName.isOptional), year: Number(year) },
      });
      setEditingFeeName(null);
      setError("");
    } finally {
      setSaving(false);
    }
  }

  function requestDeleteFeeName(feeNameItem) {
    const usedInFeeTypes = feeTypes.some((item) => item.feeNameId === feeNameItem.id);
    const usedInBankAccounts = bankAccounts.some((item) => item.feeNameId === feeNameItem.id);
    if (usedInFeeTypes || usedInBankAccounts) {
      const places = [
        usedInFeeTypes ? "assigned fees" : "",
        usedInBankAccounts ? "bank accounts" : "",
      ].filter(Boolean).join(", ");
      setError(`Fee name ${feeNameItem.name} is used in ${places}, so can't be deleted.`);
      setEditingFeeName({
        ...feeNameItem,
        amount: String(feeNameItem.amount || ""),
        assignRoutes: Boolean(feeNameItem.assignRoutes),
        isOptional: Boolean(feeNameItem.isOptional),
        periodCount: feeNameItem.periodCount || feeNameItem.paymentPeriods?.length || 1,
        periods: feeNamePeriodsForEdit(feeNameItem),
      });
      return;
    }
    setConfirmDelete(feeNameItem);
  }

  async function confirmDeleteFeeName() {
    if (!confirmDelete) return;
    setSaving(true);
    try {
      await deleteDoc(doc(db, "feeNames", confirmDelete.id));
      recordActivity({
        action: "fee_names.deleted",
        actor: profile,
        schoolId,
        entity: "feeNames",
        entityId: confirmDelete.id,
        details: { name: confirmDelete.name, amount: Number(confirmDelete.amount || 0), year: Number(year) },
      });
      setConfirmDelete(null);
      setEditingFeeName(null);
      setError("");
    } finally {
      setSaving(false);
    }
  }

  const allocated = feePeriodAllocated();
  const balance = Number(feeName.amount || 0) - allocated;

  return (
    <Modal title="Add fees" onClose={onClose}>
      <form onSubmit={addFeeName} className="form-stack payment-period-form">
        <div className="form-grid">
          <label>Fee name<input required placeholder="Fee name" value={feeName.name} onChange={(e) => setFeeName({ ...feeName, name: e.target.value })} /></label>
          <label>Amount<input required type="number" min="0" placeholder="Amount" value={feeName.amount} onChange={(e) => setFeeName({ ...feeName, amount: e.target.value })} /></label>
          <label>Fee requirement
            <select
              value={feeName.isOptional ? "optional" : "mandatory"}
              onChange={(event) => setFeeName({ ...feeName, isOptional: event.target.value === "optional" })}
            >
              <option value="mandatory">Mandatory (Required for every student in class)</option>
              <option value="optional">Optional (Assigned to selected students only)</option>
            </select>
          </label>
          <label>Payment terms
            <select value={feeName.periodCount} onChange={(event) => changeFeePeriodCount(event.target.value)}>
              <option value="1">One term</option>
              <option value="2">Two terms</option>
              <option value="3">Three terms</option>
              <option value="4">Four terms</option>
            </select>
          </label>
          <label className="checkbox-line full-span">
            <input
              type="checkbox"
              checked={Boolean(feeName.assignRoutes)}
              onChange={(event) => setFeeName({ ...feeName, assignRoutes: event.target.checked })}
            />
            <span>Assign routes to this fee (students with this fee must select a route)</span>
          </label>
          {feeName.isOptional && (
            <p className="row-note full-span" style={{ margin: 0 }}>
              Optional fee: Assigned only to chosen students in a class. If a student pays all mandatory fees and leaves this fee at 0 paid, it will be automatically removed from that student.
            </p>
          )}
        </div>
        <div className="payment-period-grid">
          {feeName.periods.map((period, periodIndex) => {
            const inputMax = feePeriodRemainingForInput(periodIndex);
            return (
              <section className="payment-period-box" key={period.id}>
                <h3>{termName(period, periodIndex)}</h3>
                <div className="month-grid">
                  {monthOptions.map((month) => {
                    const locked = periodMonthLocked(feeName.periods || [], month, periodIndex);
                    const selected = period.months.includes(month);
                    return (
                      <label className={`checkbox-line month-option ${locked ? "month-locked" : ""}`} key={month}>
                        <input
                          type="checkbox"
                          checked={selected}
                          disabled={locked && !selected}
                          onChange={() => toggleFeePeriodMonth(periodIndex, month)}
                        />
                        <span>{month}</span>
                      </label>
                    );
                  })}
                </div>
                <label className={`period-fee-limit ${balance === 0 && Number(feeName.amount || 0) > 0 ? "balance-ok-inline" : ""}`}>
                  <span className="period-fee-title">{feeName.name || "Fee"}</span>
                  <span className="period-fee-meta">
                    Total {money.format(feeName.amount || 0)} | Allocated {money.format(allocated)} | Debt {money.format(balance)}
                  </span>
                  <input
                    type="number"
                    min="0"
                    max={inputMax}
                    value={period.amount || ""}
                    onChange={(event) => setFeePeriodAmount(periodIndex, event.target.value)}
                  />
                </label>
              </section>
            );
          })}
        </div>
        {error && <p className="error">{error}</p>}
        <button className="primary setup-submit-button" disabled={!schoolId || !feePeriodsBalanced() || saving}>
          {saving ? <Loader small /> : <Plus size={17} />} Add fee name
        </button>
      </form>
      <div className="setup-fold-area">
        <button type="button" className="setup-fold-trigger" onClick={() => setExpanded((value) => !value)}>
          <span>{expanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />} Saved fee names</span>
          <strong>{feeNames.length}</strong>
        </button>
        {expanded && (
          <div className="setup-inline-list">
            {feeNames.length === 0 ? <p className="empty-inline">No fee names yet</p> : feeNames.map((item) => {
              const isEditing = editingFeeName?.id === item.id;
              const editAllocated = isEditing ? editingFeeAllocated() : 0;
              const editBalance = isEditing ? Number(editingFeeName.amount || 0) - editAllocated : 0;
              return (
                <div className="setup-list-row" key={item.id}>
                  {isEditing ? (
                    <>
                      <input required value={editingFeeName.name} onChange={(e) => setEditingFeeName({ ...editingFeeName, name: e.target.value })} />
                      <input required type="number" min="0" value={editingFeeName.amount} onChange={(e) => setEditingFeeName({ ...editingFeeName, amount: e.target.value })} />
                      <div className="fee-edit-periods full-span">
                        <label>Fee requirement
                          <select
                            value={editingFeeName.isOptional ? "optional" : "mandatory"}
                            onChange={(event) => setEditingFeeName({ ...editingFeeName, isOptional: event.target.value === "optional" })}
                          >
                            <option value="mandatory">Mandatory (Required for every student in class)</option>
                            <option value="optional">Optional (Assigned to selected students only)</option>
                          </select>
                        </label>
                        <label>Payment terms
                          <select value={editingFeeName.periodCount || editingFeeName.periods?.length || 1} onChange={(event) => changeEditingFeePeriodCount(event.target.value)}>
                            <option value="1">One term</option>
                            <option value="2">Two terms</option>
                            <option value="3">Three terms</option>
                            <option value="4">Four terms</option>
                          </select>
                        </label>
                        <label className="checkbox-line">
                          <input
                            type="checkbox"
                            checked={Boolean(editingFeeName.assignRoutes)}
                            onChange={(event) => setEditingFeeName({ ...editingFeeName, assignRoutes: event.target.checked })}
                          />
                          <span>Assign routes to this fee (students must select a route)</span>
                        </label>
                        <div className="payment-period-grid">
                          {(editingFeeName.periods || []).map((period, periodIndex) => {
                            const inputMax = editingFeeRemainingForInput(periodIndex);
                            return (
                              <section className="payment-period-box" key={period.id}>
                                <h3>{termName(period, periodIndex)}</h3>
                                <div className="month-grid">
                                  {monthOptions.map((month) => {
                                    const locked = periodMonthLocked(editingFeeName.periods || [], month, periodIndex);
                                    const selected = period.months.includes(month);
                                    return (
                                      <label className={`checkbox-line month-option ${locked ? "month-locked" : ""}`} key={month}>
                                        <input
                                          type="checkbox"
                                          checked={selected}
                                          disabled={locked && !selected}
                                          onChange={() => toggleEditingFeePeriodMonth(periodIndex, month)}
                                        />
                                        <span>{month}</span>
                                      </label>
                                    );
                                  })}
                                </div>
                                <label className={`period-fee-limit ${editBalance === 0 && Number(editingFeeName.amount || 0) > 0 ? "balance-ok-inline" : ""}`}>
                                  <span className="period-fee-title">{editingFeeName.name || "Fee"}</span>
                                  <span className="period-fee-meta">
                                    Total {money.format(editingFeeName.amount || 0)} | Allocated {money.format(editAllocated)} | Debt {money.format(editBalance)}
                                  </span>
                                  <input
                                    type="number"
                                    min="0"
                                    max={inputMax}
                                    value={period.amount || ""}
                                    onChange={(event) => setEditingFeePeriodAmount(periodIndex, event.target.value)}
                                  />
                                </label>
                              </section>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  ) : (
                      <>
                        <span>
                          {item.name}{item.assignRoutes ? " (Routes)" : ""}{" "}
                          <span className={`fee-req-badge ${item.isOptional ? "optional" : "mandatory"}`}>
                            {item.isOptional ? "Optional" : "Mandatory"}
                          </span>
                        </span>
                        <strong>{money.format(item.amount || 0)}</strong>
                      </>
                    )}
                  <div className="row-actions">
                    {isEditing ? (
                      <>
                        <button type="button" className="primary action-button compact-button" onClick={saveFeeNameEdit} disabled={saving}>{saving ? <Loader small /> : null} Save</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setEditingFeeName(null);
                          setError("");
                        }}>Cancel</button>
                      </>
                    ) : confirmDelete?.id === item.id ? (
                      <>
                        <button type="button" className="action-button danger-button compact-button" onClick={confirmDeleteFeeName} disabled={saving}>{saving ? <Loader small /> : null} Confirm</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => setConfirmDelete(null)}>No</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setError("");
                          setConfirmDelete(null);
                          setEditingFeeName({
                            ...item,
                            amount: String(item.amount || ""),
                            assignRoutes: Boolean(item.assignRoutes),
                            isOptional: Boolean(item.isOptional),
                            periodCount: item.periodCount || item.paymentPeriods?.length || 1,
                            periods: feeNamePeriodsForEdit(item),
                          });
                        }}>Edit</button>
                        <button type="button" className="action-button danger-button compact-button" onClick={() => requestDeleteFeeName(item)}>Delete</button>
                      </>
                    )}
                  </div>
                  {isEditing && error && <p className="error full-span">{error}</p>}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function SetupClassModal({
  schoolId,
  year,
  profile,
  classes,
  orderedClasses,
  feeNames,
  feeTypes,
  students,
  payments,
  bankAccountByFeeNameId,
  nextClassIndex,
  onClose,
}) {
  const [klass, setKlass] = useState({ name: "", feeNameIds: [] });
  const [editingClass, setEditingClass] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [classError, setClassError] = useState("");
  const [classEditError, setClassEditError] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!expanded) return undefined;
    function closeExpandedSection(event) {
      if (!event.target.closest(".setup-fold-area")) {
        setExpanded(false);
      }
    }
    document.addEventListener("mousedown", closeExpandedSection);
    return () => document.removeEventListener("mousedown", closeExpandedSection);
  }, [expanded]);

  function toggleClassFeeName(feeNameId) {
    setKlass((current) => ({
      ...current,
      feeNameIds: current.feeNameIds.includes(feeNameId)
        ? current.feeNameIds.filter((item) => item !== feeNameId)
        : [...current.feeNameIds, feeNameId],
    }));
  }

  function toggleEditingClassFeeName(feeNameId) {
    setEditingClass((current) => ({
      ...current,
      feeNameIds: current.feeNameIds.includes(feeNameId)
        ? current.feeNameIds.filter((item) => item !== feeNameId)
        : [...current.feeNameIds, feeNameId],
    }));
  }

  function classFeeNameIds(classId) {
    return feeTypes.filter((item) => item.classId === classId).map((item) => item.feeNameId);
  }

  async function addClass(event) {
    event.preventDefault();
    const cleanClassName = klass.name.trim();
    const selectedFeeNames = feeNames.filter((item) => klass.feeNameIds.includes(item.id));
    const missingBankAccounts = selectedFeeNames.filter((item) => !bankAccountByFeeNameId.get(item.id));
    if (missingBankAccounts.length) {
      setClassError(`Register a bank account first for: ${missingBankAccounts.map((item) => item.name).join(", ")}.`);
      return;
    }

    setSaving(true);
    try {
      const classIndex = nextClassIndex;
      const classCode = `class${classIndex}`;
      const classRef = await addDoc(collection(db, "classes"), {
        name: cleanClassName,
        classCode,
        classIndex,
        schoolId,
        year: Number(year),
        createdAt: serverTimestamp(),
      });
      if (selectedFeeNames.length) {
        const batch = writeBatch(db);
        selectedFeeNames.forEach((selectedFee) => {
          const selectedBankAccount = bankAccountByFeeNameId.get(selectedFee.id);
          const feeTypeRef = doc(collection(db, "feeTypes"));
          batch.set(feeTypeRef, {
            feeNameId: selectedFee.id,
            name: selectedFee.name || "",
            assignRoutes: Boolean(selectedFee.assignRoutes),
            isOptional: Boolean(selectedFee.isOptional),
            classId: classRef.id,
            className: cleanClassName,
            classCode,
            classIndex,
            amount: Number(selectedFee.amount || 0),
            schoolId,
            bankAccountId: selectedBankAccount.id,
            bankAccountName: selectedBankAccount.accountName || "",
            bankAccountNo: selectedBankAccount.accountNo || "",
            bankName: selectedBankAccount.bankName || "",
            year: Number(year),
            createdAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      recordActivity({
        action: "classes.created",
        actor: profile,
        schoolId,
        entity: "classes",
        entityId: classRef.id,
        details: { name: cleanClassName, classCode, feeNameIds: klass.feeNameIds, year: Number(year) },
      });
      setKlass({ name: "", feeNameIds: [] });
      setClassError("");
    } finally {
      setSaving(false);
    }
  }

  async function saveClassEdit() {
    const cleanClassName = editingClass.name.trim();
    if (!cleanClassName) {
      setClassEditError("Enter class name.");
      return;
    }
    const existingClassFeeTypes = feeTypes.filter((item) => item.classId === editingClass.id);
    const selectedFeeNameIds = new Set(editingClass.feeNameIds);
    const feeTypesToDelete = existingClassFeeTypes.filter((item) => !selectedFeeNameIds.has(item.feeNameId));
    const usedFeeTypesToDelete = feeTypesToDelete.filter((feeType) => payments.some((payment) => payment.feeTypeId === feeType.id));
    if (usedFeeTypesToDelete.length) {
      setClassEditError(`Class ${classDisplayId(editingClass)} has fee records used in payments, so those fees can't be removed.`);
      return;
    }

    const existingFeeNameIds = new Set(existingClassFeeTypes.map((item) => item.feeNameId));
    const selectedFeeNames = feeNames.filter((item) => editingClass.feeNameIds.includes(item.id));
    const feeNamesToAdd = selectedFeeNames.filter((item) => !existingFeeNameIds.has(item.id));
    const missingBankAccounts = feeNamesToAdd.filter((item) => !bankAccountByFeeNameId.get(item.id));
    if (missingBankAccounts.length) {
      setClassEditError(`Register a bank account first for: ${missingBankAccounts.map((item) => item.name).join(", ")}.`);
      return;
    }
    setSaving(true);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "classes", editingClass.id), {
        name: cleanClassName,
        updatedAt: serverTimestamp(),
      });
      feeTypes.filter((item) => item.classId === editingClass.id).forEach((item) => {
        batch.update(doc(db, "feeTypes", item.id), {
          className: cleanClassName,
          updatedAt: serverTimestamp(),
        });
      });
      feeTypesToDelete.forEach((item) => {
        batch.delete(doc(db, "feeTypes", item.id));
      });
      feeNamesToAdd.forEach((selectedFee) => {
        const selectedBankAccount = bankAccountByFeeNameId.get(selectedFee.id);
        const feeTypeRef = doc(collection(db, "feeTypes"));
        batch.set(feeTypeRef, {
          feeNameId: selectedFee.id,
          name: selectedFee.name || "",
          assignRoutes: Boolean(selectedFee.assignRoutes),
          isOptional: Boolean(selectedFee.isOptional),
          classId: editingClass.id,
          className: cleanClassName,
          classCode: editingClass.classCode || classDisplayId(editingClass),
          classIndex: editingClass.classIndex ?? classOrderValue(editingClass),
          amount: Number(selectedFee.amount || 0),
          schoolId,
          bankAccountId: selectedBankAccount.id,
          bankAccountName: selectedBankAccount.accountName || "",
          bankAccountNo: selectedBankAccount.accountNo || "",
          bankName: selectedBankAccount.bankName || "",
          year: Number(year),
          createdAt: serverTimestamp(),
        });
      });
      await batch.commit();
      recordActivity({
        action: "classes.updated",
        actor: profile,
        schoolId,
        entity: "classes",
        entityId: editingClass.id,
        details: { name: cleanClassName, classCode: classDisplayId(editingClass), feeNameIds: editingClass.feeNameIds, year: Number(year) },
      });
      setEditingClass(null);
      setClassEditError("");
    } finally {
      setSaving(false);
    }
  }

  function requestDeleteClass(classItem) {
    const label = classOptionLabel(classItem);
    const usedInStudents = students.some((student) => student.classId === classItem.id);
    const usedInFeeTypes = feeTypes.some((item) => item.classId === classItem.id);
    if (usedInStudents || usedInFeeTypes) {
      const places = [
        usedInStudents ? "students" : "",
        usedInFeeTypes ? "assigned fees" : "",
      ].filter(Boolean).join(", ");
      setClassEditError(`Class ${label} is used in ${places}, so can't be deleted.`);
      setEditingClass({ ...classItem, feeNameIds: classFeeNameIds(classItem.id) });
      return;
    }
    setConfirmDeleteId(classItem.id);
  }

  async function confirmDeleteClass(classItem) {
    setSaving(true);
    try {
      await deleteDoc(doc(db, "classes", classItem.id));
      recordActivity({
        action: "classes.deleted",
        actor: profile,
        schoolId,
        entity: "classes",
        entityId: classItem.id,
        details: { name: classItem.name, classCode: classDisplayId(classItem), year: Number(year) },
      });
      setConfirmDeleteId("");
      setEditingClass(null);
      setClassEditError("");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Add class" onClose={onClose}>
      <form onSubmit={addClass} className="form-stack setup-class-form">
        <label>Class name<input required placeholder={`Next class ID: class${nextClassIndex}`} value={klass.name} onChange={(e) => setKlass({ ...klass, name: e.target.value })} /></label>
        <div className="checkbox-group">
          <span>Fee names</span>
          {feeNames.length === 0 ? <p className="empty-inline">Add fee names first.</p> : feeNames.map((item) => (
            <label className="checkbox-line" key={item.id}>
              <input type="checkbox" checked={klass.feeNameIds.includes(item.id)} onChange={() => toggleClassFeeName(item.id)} />
              <span>
                {item.name} - {money.format(item.amount || 0)}{" "}
                <span className={`fee-req-badge ${item.isOptional ? "optional" : "mandatory"}`}>
                  {item.isOptional ? "Optional" : "Mandatory"}
                </span>
              </span>
            </label>
          ))}
        </div>
        {classError && <p className="error">{classError}</p>}
        <button className="primary setup-submit-button" disabled={!schoolId || saving}>
          {saving ? <Loader small /> : <Plus size={17} />} Add class
        </button>
      </form>
      <div className="setup-fold-area">
        <button type="button" className="setup-fold-trigger" onClick={() => setExpanded((value) => !value)}>
          <span>{expanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />} Saved classes</span>
          <strong>{orderedClasses.length}</strong>
        </button>
        {expanded && (
          <div className="setup-inline-list">
            {orderedClasses.length === 0 ? <p className="empty-inline">No classes yet</p> : orderedClasses.map((item) => {
              const isEditing = editingClass?.id === item.id;
              return (
                <div className="setup-list-row class-list-row" key={item.id}>
                  {isEditing ? (
                    <input required value={editingClass.name} onChange={(e) => setEditingClass({ ...editingClass, name: e.target.value })} />
                  ) : (
                    <span>{item.name}</span>
                  )}
                  <strong>{classDisplayId(item)}</strong>
                  <div className="row-actions">
                    {isEditing ? (
                      <>
                        <button type="button" className="primary action-button compact-button" onClick={saveClassEdit} disabled={saving}>{saving ? <Loader small /> : null} Save</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setEditingClass(null);
                          setClassEditError("");
                        }}>Cancel</button>
                      </>
                    ) : confirmDeleteId === item.id ? (
                      <>
                        <button type="button" className="action-button danger-button compact-button" onClick={() => confirmDeleteClass(item)} disabled={saving}>{saving ? <Loader small /> : null} Confirm</button>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => setConfirmDeleteId("")}>No</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="action-button secondary-button compact-button" onClick={() => {
                          setClassEditError("");
                          setConfirmDeleteId("");
                          setEditingClass({ ...item, feeNameIds: classFeeNameIds(item.id) });
                        }}>Edit</button>
                        <button type="button" className="action-button danger-button compact-button" onClick={() => requestDeleteClass(item)}>Delete</button>
                      </>
                    )}
                  </div>
                  {isEditing && (
                    <div className="checkbox-group class-edit-fees full-span">
                      <span>Fee names</span>
                      {feeNames.length === 0 ? <p className="empty-inline">Add fee names first.</p> : feeNames.map((feeNameItem) => (
                        <label className="checkbox-line" key={feeNameItem.id}>
                          <input type="checkbox" checked={editingClass.feeNameIds.includes(feeNameItem.id)} onChange={() => toggleEditingClassFeeName(feeNameItem.id)} />
                          <span>
                            {feeNameItem.name} - {money.format(feeNameItem.amount || 0)}{" "}
                            <span className={`fee-req-badge ${feeNameItem.isOptional ? "optional" : "mandatory"}`}>
                              {feeNameItem.isOptional ? "Optional" : "Mandatory"}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                  {isEditing && classEditError && <p className="error full-span">{classEditError}</p>}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function SetupBankModal({
  schoolId,
  profile,
  feeNames,
  feeTypes,
  bankAccounts,
  bankAccountsError,
  bankAccountByFeeNameId,
  canManageBankAccounts,
  onClose,
}) {
  const [bankAccount, setBankAccount] = useState({ accountNo: "", accountName: "", bankName: "", feeNameId: "" });
  const [editingBankAccount, setEditingBankAccount] = useState(null);
  const [bankAccountError, setBankAccountError] = useState("");
  const [bankAccountEditError, setBankAccountEditError] = useState("");
  const [saving, setSaving] = useState(false);

  async function addBankAccount(event) {
    event.preventDefault();
    const assignedAccount = bankAccountByFeeNameId.get(bankAccount.feeNameId);
    if (assignedAccount) {
      setBankAccountError("Already assigned account.");
      return;
    }
    setSaving(true);
    try {
      const selectedFeeName = feeNames.find((item) => item.id === bankAccount.feeNameId);
      const bankAccountData = {
        accountNo: bankAccount.accountNo.trim(),
        accountName: bankAccount.accountName.trim(),
        bankName: bankAccount.bankName.trim(),
        feeNameId: bankAccount.feeNameId,
        feeName: selectedFeeName?.name || "",
        schoolId,
        createdBy: profile.uid,
        createdAt: serverTimestamp(),
      };
      const bankAccountRef = await addDoc(collection(db, "bankAccounts"), bankAccountData);
      const batch = writeBatch(db);
      feeTypes.filter((item) => item.feeNameId === bankAccount.feeNameId).forEach((item) => {
        batch.update(doc(db, "feeTypes", item.id), {
          bankAccountId: bankAccountRef.id,
          bankAccountName: bankAccountData.accountName,
          bankAccountNo: bankAccountData.accountNo,
          bankName: bankAccountData.bankName,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      recordActivity({
        action: "bank_accounts.created",
        actor: profile,
        schoolId,
        entity: "bankAccounts",
        entityId: bankAccountRef.id,
        details: { feeName: bankAccountData.feeName, bankName: bankAccountData.bankName, accountName: bankAccountData.accountName },
      });
      setBankAccount({ accountNo: "", accountName: "", bankName: "", feeNameId: "" });
      setBankAccountError("");
    } finally {
      setSaving(false);
    }
  }

  async function saveBankAccountEdit() {
    const assignedAccount = bankAccountByFeeNameId.get(editingBankAccount.feeNameId);
    if (assignedAccount && assignedAccount.id !== editingBankAccount.id) {
      setBankAccountEditError("Already assigned account.");
      return;
    }
    setSaving(true);
    try {
      const selectedFeeName = feeNames.find((item) => item.id === editingBankAccount.feeNameId);
      const batch = writeBatch(db);
      const bankAccountData = {
        accountNo: editingBankAccount.accountNo.trim(),
        accountName: editingBankAccount.accountName.trim(),
        bankName: editingBankAccount.bankName.trim(),
        feeNameId: editingBankAccount.feeNameId,
        feeName: selectedFeeName?.name || "",
        updatedAt: serverTimestamp(),
      };
      batch.update(doc(db, "bankAccounts", editingBankAccount.id), bankAccountData);
      feeTypes.filter((item) => item.feeNameId === editingBankAccount.feeNameId).forEach((item) => {
        batch.update(doc(db, "feeTypes", item.id), {
          bankAccountId: editingBankAccount.id,
          bankAccountName: bankAccountData.accountName,
          bankAccountNo: bankAccountData.accountNo,
          bankName: bankAccountData.bankName,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      recordActivity({
        action: "bank_accounts.updated",
        actor: profile,
        schoolId,
        entity: "bankAccounts",
        entityId: editingBankAccount.id,
        details: { feeName: bankAccountData.feeName, bankName: bankAccountData.bankName, accountName: bankAccountData.accountName },
      });
      setEditingBankAccount(null);
      setBankAccountEditError("");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Bank account" onClose={onClose}>
      {bankAccountsError && <p className="error">{bankAccountsError}</p>}
      <form onSubmit={addBankAccount} className="form-stack">
        <label>Fee name<select required value={bankAccount.feeNameId} onChange={(e) => {
          const assignedAccount = bankAccountByFeeNameId.get(e.target.value);
          setBankAccount({ ...bankAccount, feeNameId: e.target.value });
          setBankAccountError(assignedAccount ? "Already assigned account." : "");
        }}><option value="">Select fee name</option>{feeNames.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        {bankAccountError && <p className="error">{bankAccountError}</p>}
        <label>Account number<input required value={bankAccount.accountNo} onChange={(e) => setBankAccount({ ...bankAccount, accountNo: e.target.value })} /></label>
        <label>Account name<input required value={bankAccount.accountName} onChange={(e) => setBankAccount({ ...bankAccount, accountName: e.target.value })} /></label>
        <label>Bank name<input required value={bankAccount.bankName} onChange={(e) => setBankAccount({ ...bankAccount, bankName: e.target.value })} /></label>
        <button className="primary setup-submit-button" disabled={!schoolId || Boolean(bankAccountError) || saving}>
          {saving ? <Loader small /> : <Plus size={17} />} Add bank account
        </button>
      </form>
      <h3 className="subheading">Saved accounts</h3>
      <DataTable
        columns={["Fee", "Account No", "Account Name", "Bank Name", "Action"]}
        rows={bankAccounts.map((item) => {
          const isEditing = editingBankAccount?.id === item.id;
          return [
            isEditing ? <select required value={editingBankAccount.feeNameId} onChange={(e) => {
              const assignedAccount = bankAccountByFeeNameId.get(e.target.value);
              setEditingBankAccount({ ...editingBankAccount, feeNameId: e.target.value });
              setBankAccountEditError(assignedAccount && assignedAccount.id !== editingBankAccount.id ? "Already assigned account." : "");
            }}><option value="">Select fee name</option>{feeNames.map((feeNameItem) => <option key={feeNameItem.id} value={feeNameItem.id}>{feeNameItem.name}</option>)}</select> : item.feeName || feeNames.find((feeNameItem) => feeNameItem.id === item.feeNameId)?.name || "-",
            isEditing ? <input required value={editingBankAccount.accountNo} onChange={(e) => setEditingBankAccount({ ...editingBankAccount, accountNo: e.target.value })} /> : item.accountNo,
            isEditing ? <input required value={editingBankAccount.accountName} onChange={(e) => setEditingBankAccount({ ...editingBankAccount, accountName: e.target.value })} /> : item.accountName,
            isEditing ? <input required value={editingBankAccount.bankName} onChange={(e) => setEditingBankAccount({ ...editingBankAccount, bankName: e.target.value })} /> : item.bankName,
            isEditing ? (
              <div>
                {bankAccountEditError && <p className="error">{bankAccountEditError}</p>}
                <div className="row-actions">
                  <button className="primary action-button compact-button" onClick={saveBankAccountEdit} disabled={Boolean(bankAccountEditError) || saving}>{saving ? <Loader small /> : null} Save</button>
                  <button className="action-button secondary-button compact-button" onClick={() => setEditingBankAccount(null)}>Cancel</button>
                </div>
              </div>
            ) : (
              <button className="action-button secondary-button compact-button" onClick={() => {
                setBankAccountEditError("");
                setEditingBankAccount({ ...item, feeNameId: item.feeNameId || "" });
              }} disabled={!canManageBankAccounts}>Edit</button>
            ),
          ];
        })}
      />
    </Modal>
  );
}

export function Setup({ schoolId, year, profile, isSuper, availableYears = [], schools = [], currentSchool = null }) {
  const { items: classes, loading: classesLoading, error: classesError } = useScoped("classes", schoolId, year, "name");
  const { items: feeNames, loading: feeNamesLoading, error: feeNamesError } = useScoped("feeNames", schoolId, year, "name");
  const { items: feeTypes, loading: feeTypesLoading, error: feeTypesError } = useScoped("feeTypes", schoolId, year, "name");
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const nextAcademicYear = Number(year) + 1;
  const nextYearIsAvailable = availableYears.includes(nextAcademicYear);
  const { items: nextYearClasses } = useScoped("classes", schoolId, nextAcademicYear, "name");
  const { items: nextYearFeeNames } = useScoped("feeNames", schoolId, nextAcademicYear, "name");
  const { items: nextYearFeeTypes } = useScoped("feeTypes", schoolId, nextAcademicYear, "name");
  const { items: setupRegistrations } = useCollection("setupRegistrations", [
    ["schoolId", "==", schoolId || "__none__"],
    ["fromYear", "==", Number(year)],
    ["toYear", "==", nextAcademicYear],
  ], "createdAt", Boolean(schoolId && year && nextYearIsAvailable));
  const { items: bankAccounts, loading: bankAccountsLoading, error: bankAccountsError } = useCollection("bankAccounts", [["schoolId", "==", schoolId || "__none__"]], "bankName", Boolean(schoolId));
  const setupFetching = classesLoading || feeNamesLoading || feeTypesLoading || studentsLoading || paymentsLoading || bankAccountsLoading;
  const hasNextYearSetup = Boolean(nextYearClasses.length || nextYearFeeNames.length || nextYearFeeTypes.length);
  const setupRegistration = hasNextYearSetup ? setupRegistrations.find((item) => item.status === "registered") || null : null;
  const canCopyToNextYear = nextYearIsAvailable && !setupRegistration;

  const [editingFeeType, setEditingFeeType] = useState(null);
  const [activeSetupModal, setActiveSetupModal] = useState(null);
  const [feeEditError, setFeeEditError] = useState("");
  const [copySetupMessage, setCopySetupMessage] = useState("");
  const [copySetupError, setCopySetupError] = useState("");
  const [setupTransferOpen, setSetupTransferOpen] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const canAssignFees = isSuper || profile.role === "school_admin";
  const canManageBankAccounts = isSuper || profile.role === "school_admin";
  const transferTargetSchools = useMemo(
    () => schools.filter((school) => school.id !== schoolId),
    [schools, schoolId],
  );
  const orderedClasses = useMemo(
    () => [...classes].sort((a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || ""))),
    [classes],
  );
  const classById = useMemo(
    () => new Map(classes.map((item) => [item.id, item])),
    [classes],
  );
  const feeNameById = useMemo(
    () => new Map(feeNames.map((item) => [item.id, item])),
    [feeNames],
  );
  const bankAccountById = useMemo(
    () => new Map(bankAccounts.map((item) => [item.id, item])),
    [bankAccounts],
  );
  const bankAccountByFeeNameId = useMemo(() => {
    const map = new Map();
    for (const account of bankAccounts) {
      if (account.feeNameId && !map.has(account.feeNameId)) map.set(account.feeNameId, account);
    }
    return map;
  }, [bankAccounts]);
  const bankAccountsByFeeNameId = useMemo(() => {
    const map = new Map();
    for (const account of bankAccounts) {
      if (!account.feeNameId) continue;
      if (!map.has(account.feeNameId)) map.set(account.feeNameId, []);
      map.get(account.feeNameId).push(account);
    }
    return map;
  }, [bankAccounts]);
  const nextClassIndexValue = useMemo(() => {
    const existingIndexes = classes.map(classOrderValue).filter((value) => value !== Number.MAX_SAFE_INTEGER);
    return existingIndexes.length ? Math.max(...existingIndexes) + 1 : classes.length;
  }, [classes]);
  const sortedFeeTypes = useMemo(
    () => [...feeTypes].sort((a, b) => (
      classOrderValue(classById.get(a.classId)) - classOrderValue(classById.get(b.classId))
      || String(a.name || "").localeCompare(String(b.name || ""))
    )),
    [feeTypes, classById],
  );

  function accountLabel(account) {
    if (!account) return "-";
    return `${account.bankName} - ${account.accountName} - ${account.accountNo}`;
  }

  function feeClassAssigned({ feeNameId, classId }, ignoreId = "") {
    if (!feeNameId || !classId) return false;
    return feeTypes.some((item) => (
      item.id !== ignoreId
      && item.feeNameId === feeNameId
      && sameClassByIdOrName(item.classId, classId, classes)
    ));
  }

  function feeAssignmentMessage(isAssigned) {
    return isAssigned ? "Fee name and class already assigned." : "";
  }

  const currentYearRoutes = useMemo(() => schoolRoutesForYear(currentSchool, year), [currentSchool, year]);
  const nextYearRoutes = useMemo(() => schoolRoutesForYear(currentSchool, nextAcademicYear), [currentSchool, nextAcademicYear]);
  const missingNextYearRoutes = useMemo(() => {
    const nextNames = new Set(nextYearRoutes.map((r) => normalizeCsvKey(r.name)));
    const nextCopiedIds = new Set(nextYearRoutes.map((r) => r.copiedFromRouteId).filter(Boolean));
    return currentYearRoutes.filter((r) => !nextNames.has(normalizeCsvKey(r.name)) && !nextCopiedIds.has(r.id));
  }, [currentYearRoutes, nextYearRoutes]);

  function requestCopySetupToNextYear() {
    setCopySetupMessage("");
    setCopySetupError("");
    if (!canAssignFees || !canCopyToNextYear) return;
    if (!schoolId) {
      setCopySetupError("Select a school first.");
      return;
    }
    if (!feeNames.length && !classes.length && !feeTypes.length && !currentYearRoutes.length) {
      setCopySetupError("No current setup to copy.");
      return;
    }
    if (setupRegistration) {
      setCopySetupMessage(`Registered in ${nextAcademicYear}.`);
      return;
    }
    const hasExistingNextSetup = nextYearFeeNames.length || nextYearClasses.length || nextYearFeeTypes.length || nextYearRoutes.length;
    const message = hasExistingNextSetup
      ? `Some setup exists in ${nextAcademicYear}. Missing classes, fees, bank accounts, routes, and configured fee types only will be added. Continue?`
      : `Register current classes, fees, bank accounts, routes, and configured fee types in ${nextAcademicYear}?`;
    setConfirmDialog({
      type: "copyNextYear",
      title: `Register setup in ${nextAcademicYear}`,
      message,
      confirmLabel: "Register setup",
      danger: false,
    });
  }

  async function syncRoutesToNextYear() {
    if (!schoolId || !nextYearIsAvailable) return;
    setCopySetupMessage("");
    setCopySetupError("");
    setConfirmBusy(true);
    try {
      const schoolSnap = await getDoc(doc(db, "schools", schoolId));
      const schoolData = schoolSnap.exists() ? { id: schoolSnap.id, ...schoolSnap.data() } : currentSchool;
      const sourceRoutes = schoolRoutesForYear(schoolData, year);
      const nextRoutesByYear = { ...(schoolData?.routesByYear || {}) };
      const existingNextRoutes = Array.isArray(nextRoutesByYear[String(nextAcademicYear)]) ? nextRoutesByYear[String(nextAcademicYear)] : [];
      const existingNames = new Set(existingNextRoutes.map((r) => normalizeCsvKey(r.name)));
      const existingCopiedIds = new Set(existingNextRoutes.map((r) => r.copiedFromRouteId).filter(Boolean));
      let nextIndex = nextRouteNumberMeta(existingNextRoutes).routeIndex;
      const copiedRoutes = [];
      sourceRoutes.forEach((route) => {
        if (existingNames.has(normalizeCsvKey(route.name)) || existingCopiedIds.has(route.id)) return;
        copiedRoutes.push({
          id: makeSessionId(),
          routeIndex: nextIndex,
          routeCode: routeNumberLabel(nextIndex),
          name: route.name,
          year: nextAcademicYear,
          copiedFromYear: Number(year),
          copiedFromRouteId: route.id,
          createdAt: Date.now(),
        });
        existingNames.add(normalizeCsvKey(route.name));
        existingCopiedIds.add(route.id);
        nextIndex += 1;
      });
      if (copiedRoutes.length > 0) {
        nextRoutesByYear[String(nextAcademicYear)] = [...existingNextRoutes, ...copiedRoutes];
        await updateDoc(doc(db, "schools", schoolId), {
          routesByYear: nextRoutesByYear,
          updatedAt: serverTimestamp(),
        });
        recordActivity({
          action: "routes.synced_to_next_year",
          actor: profile,
          schoolId,
          entity: "schools",
          entityId: schoolId,
          details: { fromYear: Number(year), toYear: nextAcademicYear, count: copiedRoutes.length },
        });
        setCopySetupMessage(`Copied ${copiedRoutes.length} route(s) to ${nextAcademicYear}.`);
      } else {
        setCopySetupMessage(`All routes are already present in ${nextAcademicYear}.`);
      }
    } catch (err) {
      setCopySetupError(err?.message || "Failed to copy routes.");
    } finally {
      setConfirmBusy(false);
    }
  }

  async function executeCopySetupToNextYear() {
    setConfirmBusy(true);
    try {
      const summary = await copySchoolSetupBetweenYears({
        schoolId,
        fromYear: Number(year),
        toYear: nextAcademicYear,
        profile,
        includeFees: true,
        includePayroll: false,
      });
      setCopySetupMessage(
        `Registered Fees setup in ${nextAcademicYear}. Copied: ${summary.copiedFeeNames} fees, ${summary.copiedClasses} classes, ${summary.copiedBankAccounts} bank accounts, ${summary.copiedFeeTypes} configured fee types, ${summary.copiedRoutes} routes.`,
      );
      setConfirmDialog(null);
    } catch (error) {
      setCopySetupError(error?.message || "Setup registration failed.");
      setConfirmDialog(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  async function saveFeeTypeEdit() {
    if (feeClassAssigned(editingFeeType, editingFeeType.id)) {
      setFeeEditError(feeAssignmentMessage(true));
      return;
    }
    if (!editingFeeType.bankAccountId) {
      setFeeEditError("Select bank account.");
      return;
    }

    const selectedFeeName = feeNames.find((item) => item.id === editingFeeType.feeNameId);
    const selectedBankAccount = bankAccountById.get(editingFeeType.bankAccountId);
    const targetClass = classById.get(editingFeeType.classId);
    await updateDoc(doc(db, "feeTypes", editingFeeType.id), {
      feeNameId: editingFeeType.feeNameId,
      name: selectedFeeName?.name || "",
      assignRoutes: Boolean(selectedFeeName?.assignRoutes),
      isOptional: Boolean(selectedFeeName?.isOptional ?? editingFeeType.isOptional),
      classId: editingFeeType.classId,
      className: targetClass?.name || "",
      classCode: targetClass?.classCode || "",
      classIndex: targetClass?.classIndex ?? "",
      amount: Number(editingFeeType.amount),
      bankAccountId: editingFeeType.bankAccountId,
      bankAccountName: selectedBankAccount?.accountName || "",
      bankAccountNo: selectedBankAccount?.accountNo || "",
      bankName: selectedBankAccount?.bankName || "",
      updatedAt: serverTimestamp(),
    });
    recordActivity({
      action: "fee_types.updated",
      actor: profile,
      schoolId,
      entity: "feeTypes",
      entityId: editingFeeType.id,
      details: { feeNameId: editingFeeType.feeNameId, classId: editingFeeType.classId, amount: Number(editingFeeType.amount) },
    });
    setEditingFeeType(null);
    setFeeEditError("");
  }

  function requestDeleteFeeTypeItem(feeTypeItem) {
    if (payments.some((payment) => payment.feeTypeId === feeTypeItem.id)) {
      setFeeEditError(`Configured fee ${feeTypeItem.name} is used in payments, so can't be deleted.`);
      setEditingFeeType({ ...feeTypeItem, amount: String(feeTypeItem.amount || ""), bankAccountId: feeTypeItem.bankAccountId || "" });
      return;
    }
    const className = classById.get(feeTypeItem.classId)?.name || "this class";
    setConfirmDialog({
      type: "deleteFeeType",
      item: feeTypeItem,
      title: "Delete configured fee",
      message: `Delete ${feeTypeItem.name} for ${className}?`,
      confirmLabel: "Delete",
      danger: true,
    });
  }

  async function executeDeleteFeeTypeItem(feeTypeItem) {
    setConfirmBusy(true);
    try {
      await deleteDoc(doc(db, "feeTypes", feeTypeItem.id));
      recordActivity({
        action: "fee_types.deleted",
        actor: profile,
        schoolId,
        entity: "feeTypes",
        entityId: feeTypeItem.id,
        details: { feeNameId: feeTypeItem.feeNameId, classId: feeTypeItem.classId, amount: Number(feeTypeItem.amount || 0), year: Number(year) },
      });
      setEditingFeeType(null);
      setFeeEditError("");
      setConfirmDialog(null);
    } finally {
      setConfirmBusy(false);
    }
  }

  return (
    <>
      <div className="page-actions">
        {canAssignFees ? (
          <>
            <button className="primary setup-action-button" onClick={() => setActiveSetupModal("fees")} disabled={!schoolId}>
              <Plus size={17} /> 1. Fee names
            </button>
            <button className="primary setup-action-button" onClick={() => {
              setCopySetupMessage("");
              setCopySetupError("");
              setActiveSetupModal("class");
            }} disabled={!schoolId}>
              <Plus size={17} /> 2. Classes &amp; fees
            </button>
            <button className="primary setup-action-button" onClick={() => setActiveSetupModal("bank")} disabled={!schoolId}>
              <Plus size={17} /> 3. Bank accounts
            </button>
            <button className="primary setup-action-button" onClick={() => setActiveSetupModal("routes")} disabled={!schoolId}>
              <Route size={17} /> 4. Transport routes
            </button>
          </>
        ) : (
          <p className="notice">Only school admins and super admins can configure academic setup.</p>
        )}
      </div>
      <Panel title="Configured fee types">
        {!schoolId && <p className="notice">Select a school first.</p>}
        {classesError && <p className="error">{classesError}</p>}
        {feeNamesError && <p className="error">{feeNamesError}</p>}
        {feeTypesError && <p className="error">{feeTypesError}</p>}
        {canAssignFees && (nextYearIsAvailable || isSuper) && (
          <div className="setup-copy-box">
            {nextYearIsAvailable && (
              <button type="button" className="primary setup-action-button" onClick={requestCopySetupToNextYear} disabled={!schoolId || Boolean(setupRegistration) || confirmBusy}>
                {confirmBusy ? <Loader small /> : <Plus size={17} />} {setupRegistration ? `Registered in ${nextAcademicYear}` : `Register setup in ${nextAcademicYear}`}
              </button>
            )}
            {nextYearIsAvailable && setupRegistration && missingNextYearRoutes.length > 0 && (
              <button
                type="button"
                className="action-button secondary-button setup-action-button"
                onClick={syncRoutesToNextYear}
                disabled={!schoolId || confirmBusy}
              >
                {confirmBusy ? <Loader small /> : <Route size={17} />} Copy {missingNextYearRoutes.length} route(s) to {nextAcademicYear}
              </button>
            )}
            {isSuper && (
              <button
                type="button"
                className="action-button secondary-button setup-action-button"
                onClick={() => setSetupTransferOpen(true)}
                disabled={!schoolId || transferTargetSchools.length === 0}
              >
                <ArrowRight size={17} /> Transfer setup
              </button>
            )}
            {nextYearIsAvailable && setupRegistration && <p className="success">Registered in {nextAcademicYear}.</p>}
            {copySetupMessage && <p className="success">{copySetupMessage}</p>}
            {copySetupError && <p className="error">{copySetupError}</p>}
          </div>
        )}
        <DataTable
          loading={setupFetching}
          loadingText="Loading academic setup..."
          columns={["Fee", "Class", "Bank Account", "Amount", "Action"]}
          items={sortedFeeTypes}
          getSortValue={(item, colIndex) => {
            if (colIndex === 0) return item.name || "";
            if (colIndex === 1) return classOrderValue(classById.get(item.classId));
            if (colIndex === 2) {
              const account = bankAccountById.get(item.bankAccountId);
              return accountLabel(account) !== "-" ? accountLabel(account) : `${item.bankName || ""} ${item.bankAccountName || ""} ${item.bankAccountNo || ""}`.trim();
            }
            if (colIndex === 3) return Number(item.amount || 0);
            return "";
          }}
          renderRow={(item) => {
            const account = bankAccountById.get(item.bankAccountId);
            const isEditing = editingFeeType?.id === item.id;
            const editingFeeBankAccounts = isEditing ? (bankAccountsByFeeNameId.get(editingFeeType.feeNameId) || []) : [];
            const editIsAlreadyAssigned = isEditing && feeClassAssigned(editingFeeType, editingFeeType.id);
            const bankDisplay = accountLabel(account) !== "-"
              ? accountLabel(account)
              : `${item.bankName || ""} ${item.bankAccountName || ""} ${item.bankAccountNo || ""}`.trim() || "-";
            const hasRoute = feeRequiresRoute(item, feeNameById);
            const isOptionalFee = feeIsOptional(item, feeNameById);
            return [
              isEditing ? (
                <select required value={editingFeeType.feeNameId} onChange={(e) => {
                  const linkedAccount = bankAccountByFeeNameId.get(e.target.value);
                  const selectedFeeName = feeNames.find((feeNameItem) => feeNameItem.id === e.target.value);
                  const nextFee = { ...editingFeeType, feeNameId: e.target.value, amount: selectedFeeName?.amount !== undefined ? String(selectedFeeName.amount) : editingFeeType.amount, bankAccountId: linkedAccount?.id || "" };
                  setEditingFeeType(nextFee);
                  setFeeEditError(feeAssignmentMessage(feeClassAssigned(nextFee, editingFeeType.id)));
                }}>
                  <option value="">Select fee name</option>
                  {feeNames.map((feeNameItem) => <option key={feeNameItem.id} value={feeNameItem.id}>{feeNameItem.name} - {money.format(feeNameItem.amount || 0)}</option>)}
                </select>
              ) : (
                <span>
                  {item.name}{" "}
                  <span className={`fee-req-badge ${isOptionalFee ? "optional" : "mandatory"}`}>
                    {isOptionalFee ? "Optional" : "Mandatory"}
                  </span>
                  {hasRoute && <> <span className="route-badge">Route assigned</span></>}
                </span>
              ),
              isEditing ? (
                <select required value={editingFeeType.classId} onChange={(e) => {
                  const nextFee = { ...editingFeeType, classId: e.target.value };
                  setEditingFeeType(nextFee);
                  setFeeEditError(feeAssignmentMessage(feeClassAssigned(nextFee, editingFeeType.id)));
                }}>
                  <option value="">Select class</option>
                  {orderedClasses.map((classItem) => <option key={classItem.id} value={classItem.id}>{classOptionLabel(classItem)}</option>)}
                </select>
              ) : classById.get(item.classId)?.name || "-",
              isEditing ? (
                <select required value={editingFeeType.bankAccountId} onChange={(e) => setEditingFeeType({ ...editingFeeType, bankAccountId: e.target.value })}>
                  <option value="">{editingFeeType.feeNameId ? "Select bank account" : "Select fee name first"}</option>
                  {editingFeeBankAccounts.map((bankAccountItem) => <option key={bankAccountItem.id} value={bankAccountItem.id}>{accountLabel(bankAccountItem)}</option>)}
                </select>
              ) : bankDisplay,
              isEditing ? (
                <input required type="number" min="0" value={editingFeeType.amount} onChange={(e) => setEditingFeeType({ ...editingFeeType, amount: e.target.value })} />
              ) : (
                <span className="money-cell">{money.format(item.amount)}</span>
              ),
              isEditing ? (
                <div>
                  {(feeEditError || editIsAlreadyAssigned) && <p className="error">{feeEditError || feeAssignmentMessage(editIsAlreadyAssigned)}</p>}
                  <div className="row-actions">
                    <button className="primary action-button compact-button" onClick={saveFeeTypeEdit} disabled={Boolean(feeEditError) || editIsAlreadyAssigned}>Save</button>
                    <button className="action-button secondary-button compact-button" onClick={() => {
                      setEditingFeeType(null);
                      setFeeEditError("");
                    }}>Cancel</button>
                  </div>
                </div>
              ) : (
                <div className="row-actions">
                  <button className="action-button secondary-button compact-button" onClick={() => {
                    setFeeEditError("");
                    setEditingFeeType({ ...item, amount: String(item.amount || ""), bankAccountId: item.bankAccountId || account?.id || "" });
                  }} disabled={!canAssignFees}>Edit</button>
                  <button className="action-button danger-button compact-button" onClick={() => requestDeleteFeeTypeItem(item)} disabled={!canAssignFees}>Delete</button>
                </div>
              ),
            ];
          }}
        />
      </Panel>
      {setupTransferOpen && (
        <SetupTransferModal
          year={year}
          schoolId={schoolId}
          schools={schools}
          currentSchool={currentSchool}
          transferTargetSchools={transferTargetSchools}
          classes={classes}
          orderedClasses={orderedClasses}
          feeNames={feeNames}
          feeTypes={feeTypes}
          bankAccounts={bankAccounts}
          profile={profile}
          onSuccess={(message) => {
            setCopySetupMessage(message);
            setSetupTransferOpen(false);
          }}
          onClose={() => setSetupTransferOpen(false)}
        />
      )}
      {activeSetupModal === "fees" && (
        <SetupFeesModal
          schoolId={schoolId}
          year={year}
          profile={profile}
          feeNames={feeNames}
          feeTypes={feeTypes}
          bankAccounts={bankAccounts}
          onClose={() => setActiveSetupModal(null)}
        />
      )}
      {activeSetupModal === "class" && (
        <SetupClassModal
          schoolId={schoolId}
          year={year}
          profile={profile}
          classes={classes}
          orderedClasses={orderedClasses}
          feeNames={feeNames}
          feeTypes={feeTypes}
          students={students}
          payments={payments}
          bankAccountByFeeNameId={bankAccountByFeeNameId}
          nextClassIndex={nextClassIndexValue}
          onClose={() => setActiveSetupModal(null)}
        />
      )}
      {activeSetupModal === "bank" && (
        <SetupBankModal
          schoolId={schoolId}
          profile={profile}
          feeNames={feeNames}
          feeTypes={feeTypes}
          bankAccounts={bankAccounts}
          bankAccountsError={bankAccountsError}
          bankAccountByFeeNameId={bankAccountByFeeNameId}
          canManageBankAccounts={canManageBankAccounts}
          onClose={() => setActiveSetupModal(null)}
        />
      )}
      {activeSetupModal === "routes" && (
        <SetupRoutesModal
          schoolId={schoolId}
          year={year}
          profile={profile}
          currentSchool={currentSchool}
          students={students}
          onClose={() => setActiveSetupModal(null)}
        />
      )}
      {confirmDialog && (
        <ConfirmActionModal
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          danger={confirmDialog.danger}
          busy={confirmBusy}
          onConfirm={() => {
            if (confirmDialog.type === "copyNextYear") return executeCopySetupToNextYear();
            if (confirmDialog.type === "deleteFeeType") return executeDeleteFeeTypeItem(confirmDialog.item);
            return undefined;
          }}
          onClose={() => !confirmBusy && setConfirmDialog(null)}
        />
      )}
    </>
  );
}

