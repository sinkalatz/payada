import React, { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Pencil, Search, Trash2 } from "lucide-react";
import { Timestamp, db, deleteDoc, doc, serverTimestamp, updateDoc } from "../services/dbClient";
import { Loader, Modal, Panel, DataTable } from "../components/UiPrimitives";
import {
  money,
  todayDate,
  recordActivity,
  dateInputValue,
  dateSearchTokens,
  isActiveStudent,
  buildSchoolFeeIndexes,
  getStudentFeeTypesIndexed,
  buildStudentOptionalAutoRemovalPatch,
  useScoped,
} from "../utils/appHelpers";

export function EditPaymentModal({ payment, studentName, maxAmount, onSave, onClose }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!payment) {
      setDraft(null);
      setError("");
      return;
    }
    setDraft({
      ...payment,
      amount: Number(payment.amount || 0),
      paidDate: dateInputValue(payment.paidAt) || todayDate(),
    });
    setError("");
  }, [payment]);

  if (!payment || !draft) return null;

  async function handleSubmit(event) {
    event.preventDefault();
    const amount = Number(draft.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Enter a valid payment amount.");
      return;
    }
    if (amount > maxAmount) {
      setError(`Amount must not exceed ${money.format(maxAmount)} for this fee.`);
      return;
    }
    setSaving(true);
    try {
      await onSave(draft, amount);
    } catch (err) {
      setError(err?.message || "Failed to update payment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Edit payment - ${studentName}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="form-grid">
        <label>
          Amount
          <input required type="number" min="1" max={maxAmount} value={draft.amount} onChange={(event) => {
            setError("");
            setDraft({ ...draft, amount: event.target.value });
          }} />
        </label>
        <label>
          Paid date
          <input required type="date" value={draft.paidDate} onChange={(event) => setDraft({ ...draft, paidDate: event.target.value })} />
        </label>
        {error && <p className="error full-span">{error}</p>}
        <button className="primary full-span" disabled={saving}>{saving ? <Loader small /> : <Pencil size={17} />} Save changes</button>
      </form>
    </Modal>
  );
}

export function Payments({ schoolId, year, profile, dateFilter, onDateFilterChange }) {
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: feeNames, loading: feeNamesLoading } = useScoped("feeNames", schoolId, year, "name");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const paymentsFetching = studentsLoading || classesLoading || feeNamesLoading || feeTypesLoading || paymentsLoading;
  const [editingPayment, setEditingPayment] = useState(null);
  const [deletingPayment, setDeletingPayment] = useState(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [paymentSearch, setPaymentSearch] = useState("");
  const deferredSearch = useDeferredValue(paymentSearch);
  const canDeletePayments = ["super_admin", "school_admin", "accountant"].includes(profile.role);

  const { indexes, studentById, indexedPayments } = useMemo(() => {
    const indexes = buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames);
    const studentById = new Map();
    const activeIds = new Set();
    students.forEach((student) => {
      studentById.set(student.id, student);
      if (isActiveStudent(student)) activeIds.add(student.id);
    });
    const list = [];
    for (let i = payments.length - 1; i >= 0; i -= 1) {
      const payment = payments[i];
      if (!activeIds.has(payment.studentId)) continue;
      const studentName = studentById.get(payment.studentId)?.fullName || payment.studentName || "-";
      const feeName = indexes.feeTypeById.get(payment.feeTypeId)?.name || payment.feeTypeName || "-";
      const paidDateStr = dateInputValue(payment.paidAt) || "";
      const createdDateStr = dateInputValue(payment.createdAt) || "";
      const searchText = [
        studentName,
        feeName,
        payment.stream || "",
        payment.method || "",
        Number(payment.amount || 0),
        money.format(Number(payment.amount || 0)),
        paidDateStr,
        createdDateStr,
        ...dateSearchTokens(payment.paidAt),
        ...dateSearchTokens(payment.createdAt),
      ].join(" ").toLowerCase();
      list.push({
        payment,
        id: payment.id,
        studentName,
        feeName,
        paidDateStr,
        createdDateStr,
        paidDisplay: payment.paidAt?.toDate?.().toLocaleDateString() || "-",
        createdDisplay: payment.createdAt?.toDate?.().toLocaleString() || "-",
        searchText,
      });
    }
    return { indexes, studentById, indexedPayments: list };
  }, [classes, feeTypes, feeNames, payments, students]);

  const filteredPayments = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return indexedPayments.filter((item) => {
      if (dateFilter?.filterBy) {
        const filterDate = dateFilter.filterBy === "paidAt" ? item.paidDateStr : item.createdDateStr;
        if (!filterDate) {
          if (dateFilter?.from || dateFilter?.to) return false;
        } else if ((dateFilter?.from && filterDate < dateFilter.from) || (dateFilter?.to && filterDate > dateFilter.to)) {
          return false;
        }
      }
      return !q || item.searchText.includes(q);
    });
  }, [indexedPayments, dateFilter, deferredSearch]);

  const editingPaymentMaxAmount = useMemo(() => {
    if (!editingPayment) return Number.MAX_SAFE_INTEGER;
    const student = studentById.get(editingPayment.studentId);
    const studentFees = student ? getStudentFeeTypesIndexed(indexes, student) : [];
    const fee = studentFees.find((item) => item.id === editingPayment.feeTypeId) || indexes.feeTypeById.get(editingPayment.feeTypeId);
    if (!fee) return Number.MAX_SAFE_INTEGER;
    const totalPaid = indexes.paidByStudentFeeKey.get(`${editingPayment.studentId}|${editingPayment.feeTypeId}`) || 0;
    const paidByOtherPayments = Math.max(totalPaid - Number(editingPayment.amount || 0), 0);
    return Math.max(Number(fee.amount || 0) - paidByOtherPayments, 0);
  }, [editingPayment, indexes, studentById]);

  async function savePaymentEdit(draft, amount) {
    await updateDoc(doc(db, "payments", draft.id), {
      amount,
      method: "Bank",
      paidAt: Timestamp.fromDate(new Date(`${draft.paidDate}T12:00:00`)),
      updatedAt: serverTimestamp(),
      updatedBy: profile.uid,
    });
    const student = studentById.get(draft.studentId);
    const delta = Number(amount || 0) - Number(draft.amount || 0);
    if (student && delta > 0 && draft.feeTypeId) {
      const autoRemoval = buildStudentOptionalAutoRemovalPatch(indexes, student, { [draft.feeTypeId]: delta });
      if (autoRemoval) {
        await updateDoc(doc(db, "students", student.id), autoRemoval.patch);
      }
    }
    recordActivity({
      action: "payments.updated",
      actor: profile,
      schoolId,
      entity: "payments",
      entityId: draft.id,
      details: {
        studentId: draft.studentId,
        studentName: studentById.get(draft.studentId)?.fullName || draft.studentName || "",
        feeTypeId: draft.feeTypeId,
        feeTypeName: indexes.feeTypeById.get(draft.feeTypeId)?.name || draft.feeTypeName || "",
        amount,
        paidDate: draft.paidDate,
        year: Number(year),
      },
    });
    setEditingPayment(null);
  }

  async function confirmDeletePayment() {
    if (!deletingPayment) return;
    setDeletingBusy(true);
    try {
      await deleteDoc(doc(db, "payments", deletingPayment.id));
      recordActivity({
        action: "payments.deleted",
        actor: profile,
        schoolId,
        entity: "payments",
        entityId: deletingPayment.id,
        details: {
          studentId: deletingPayment.studentId,
          studentName: studentById.get(deletingPayment.studentId)?.fullName || deletingPayment.studentName || "",
          feeTypeId: deletingPayment.feeTypeId,
          feeTypeName: indexes.feeTypeById.get(deletingPayment.feeTypeId)?.name || deletingPayment.feeTypeName || "",
          amount: deletingPayment.amount,
          year: Number(year),
        },
      });
      setDeletingPayment(null);
    } finally {
      setDeletingBusy(false);
    }
  }

  const getPaymentSortValue = useMemo(() => (item, colIndex) => {
    if (colIndex === 0) return item.studentName;
    if (colIndex === 1) return item.feeName;
    if (colIndex === 2) return item.payment.stream || "A";
    if (colIndex === 3) return Number(item.payment.amount || 0);
    if (colIndex === 4) return item.payment.method || "";
    if (colIndex === 5) return item.paidDateStr;
    if (colIndex === 6) return item.createdDateStr;
    return "";
  }, []);

  const renderPaymentRow = (item) => [
    item.studentName,
    item.feeName,
    item.payment.stream || "A",
    <span className="money-cell">{money.format(item.payment.amount)}</span>,
    item.payment.method,
    item.paidDisplay,
    item.createdDisplay,
    <div className="table-actions">
      <button className="icon-button" onClick={() => setEditingPayment(item.payment)} title="Edit payment"><Pencil size={17} /></button>
      {canDeletePayments && <button className="icon-button danger-button" onClick={() => setDeletingPayment(item.payment)} title="Delete payment"><Trash2 size={17} /></button>}
    </div>,
  ];

  return (
    <section>
      <EditPaymentModal
        payment={editingPayment}
        studentName={editingPayment ? (studentById.get(editingPayment.studentId)?.fullName || editingPayment.studentName || "-") : "-"}
        maxAmount={editingPaymentMaxAmount}
        onSave={savePaymentEdit}
        onClose={() => setEditingPayment(null)}
      />
      {deletingPayment && (
        <Modal title="Delete payment" onClose={() => !deletingBusy && setDeletingPayment(null)}>
          <div className="form-stack">
            <p className="notice">
              Are you sure you want to delete the payment of <strong>{money.format(deletingPayment.amount || 0)}</strong> for{" "}
              <strong>{studentById.get(deletingPayment.studentId)?.fullName || deletingPayment.studentName || "this student"}</strong>? This action cannot be undone.
            </p>
            <div className="modal-actions">
              <button type="button" className="action-button secondary-button" onClick={() => setDeletingPayment(null)} disabled={deletingBusy}>Cancel</button>
              <button type="button" className="action-button danger-button" onClick={confirmDeletePayment} disabled={deletingBusy}>
                {deletingBusy ? <Loader small /> : <Trash2 size={16} />} Delete payment
              </button>
            </div>
          </div>
        </Modal>
      )}
      <div className="payments-filter-bar">
        <div className="date-filter-stack" aria-label="Filter recent payments by date">
          <label>
            Filter by
            <select
              value={dateFilter?.filterBy || ""}
              onChange={(event) => onDateFilterChange?.({
                ...dateFilter,
                filterBy: event.target.value,
              })}
            >
              <option value="">All dates</option>
              <option value="paidAt">Paid date</option>
              <option value="createdAt">Recorded date</option>
            </select>
          </label>
          <label>
            From
            <input
              type="date"
              value={dateFilter?.from || ""}
              disabled={!dateFilter?.filterBy}
              onChange={(event) => onDateFilterChange?.({ ...dateFilter, from: event.target.value })}
            />
          </label>
          <label>
            To
            <input
              type="date"
              value={dateFilter?.to || ""}
              disabled={!dateFilter?.filterBy}
              onChange={(event) => onDateFilterChange?.({ ...dateFilter, to: event.target.value })}
            />
          </label>
          {dateFilter?.filterBy && (
            <button
              className="action-button secondary-button"
              type="button"
              onClick={() => onDateFilterChange?.({ ...dateFilter, from: todayDate(), to: todayDate() })}
            >
              Today
            </button>
          )}
          {dateFilter?.filterBy && (
            <button
              className="action-button secondary-button"
              type="button"
              onClick={() => onDateFilterChange?.({ filterBy: "", from: todayDate(), to: todayDate() })}
            >
              Clear
            </button>
          )}
        </div>
        <div className="search panel-search">
          <Search size={16} />
          <input
            placeholder="Search student, fee, date, amount"
            value={paymentSearch}
            onChange={(event) => setPaymentSearch(event.target.value)}
          />
        </div>
      </div>
      <Panel title={`Recorded payments (${filteredPayments.length})`}>
        <DataTable
          columns={["Student", "Fee", "Stream", "Amount", "Method", "Paid Date", "Recorded Date", "Actions"]}
          items={filteredPayments}
          getSortValue={getPaymentSortValue}
          renderRow={renderPaymentRow}
          loading={paymentsFetching}
          loadingText="Loading payments..."
        />
      </Panel>
    </section>
  );
}

