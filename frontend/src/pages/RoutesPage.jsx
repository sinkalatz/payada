import React, { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Check, Download, Route, Search } from "lucide-react";
import { db, doc, serverTimestamp, updateDoc, writeBatch } from "../services/dbClient";
import { Loader, Modal, Panel, DataTable } from "../components/UiPrimitives";
import {
  money,
  recordActivity,
  escapeHtml,
  safeImageUrl,
  classOrderValue,
  schoolRoutesForYear,
  feeRequiresRoute,
  resolveStudentRoute,
  isActiveStudent,
  buildSchoolFeeIndexes,
  getStudentFeeTypesIndexed,
  reportStatusClassName,
  useScoped,
} from "../utils/appHelpers";

export function RoutePdfPreviewModal({ open, routes, routeRows, initialRouteId = "", currentSchool, year, onClose }) {
  const [pdfRouteFilter, setPdfRouteFilter] = useState(initialRouteId);

  useEffect(() => {
    if (open) {
      setPdfRouteFilter(initialRouteId || "");
    }
  }, [open, initialRouteId]);

  const sections = useMemo(() => {
    if (!open) return [];
    const routeMap = new Map(routes.map((route) => [route.id, route]));
    const selectedSingle = pdfRouteFilter && pdfRouteFilter !== "__all__";
    if (selectedSingle) {
      if (pdfRouteFilter === "__unassigned__") {
        const items = routeRows.filter((row) => !row.route);
        return [{
          key: "__unassigned__",
          title: "Unassigned Students (No Route)",
          subtitle: `${items.length} students`,
          items,
        }];
      }
      const route = routeMap.get(pdfRouteFilter);
      const items = routeRows.filter((row) => row.routeId === pdfRouteFilter);
      return [{
        key: pdfRouteFilter,
        title: route ? `${route.routeCode} - ${route.name}` : "Selected Route",
        subtitle: `${items.length} students`,
        items,
      }];
    }
    const grouped = routes.map((route) => {
      const items = routeRows.filter((row) => row.routeId === route.id);
      return {
        key: route.id,
        title: `${route.routeCode} - ${route.name}`,
        subtitle: `${items.length} students`,
        items,
      };
    }).filter((section) => section.items.length > 0);
    const unassigned = routeRows.filter((row) => !row.route);
    if (unassigned.length > 0) {
      grouped.push({
        key: "__unassigned__",
        title: "Unassigned Students (No Route)",
        subtitle: `${unassigned.length} students`,
        items: unassigned,
      });
    }
    return grouped;
  }, [open, routes, routeRows, pdfRouteFilter]);

  if (!open) return null;

  const totalStudentsCount = sections.reduce((sum, sec) => sum + sec.items.length, 0);
  const totalExpected = sections.reduce((sum, sec) => sum + sec.items.reduce((s, item) => s + item.expected, 0), 0);
  const totalPaid = sections.reduce((sum, sec) => sum + sec.items.reduce((s, item) => s + item.paid, 0), 0);
  const totalDebt = Math.max(totalExpected - totalPaid, 0);

  function printRoutePdf() {
    const selectedTitle = pdfRouteFilter === "__unassigned__"
      ? "Unassigned Route Students"
      : pdfRouteFilter && routes.find((r) => r.id === pdfRouteFilter)
      ? `${routes.find((r) => r.id === pdfRouteFilter).routeCode} - ${routes.find((r) => r.id === pdfRouteFilter).name}`
      : "All Routes Student List";

    const sectionHtml = sections.length ? sections.map((sec) => {
      const secExpected = sec.items.reduce((s, item) => s + item.expected, 0);
      const secPaid = sec.items.reduce((s, item) => s + item.paid, 0);
      const secDebt = Math.max(secExpected - secPaid, 0);
      const rowsHtml = sec.items.map((item, idx) => `
        <tr>
          <td>${idx + 1}</td>
          <td>${escapeHtml(item.name)}</td>
          <td>${escapeHtml(item.admission || "-")}</td>
          <td>${escapeHtml(item.classLabel)}</td>
          <td>${escapeHtml(item.phone || "-")}</td>
          <td>${escapeHtml(item.feeLabel)}</td>
          <td class="money">${escapeHtml(money.format(item.expected))}</td>
          <td class="money">${escapeHtml(money.format(item.paid))}</td>
          <td class="money">${escapeHtml(money.format(item.balance))}</td>
          <td>${escapeHtml(item.status)}</td>
        </tr>
      `).join("");
      return `
        <section class="route-section">
          <div class="route-section-head">
            <h3>${escapeHtml(sec.title)}</h3>
            <span>${sec.items.length} students</span>
          </div>
          <table>
            <thead>
              <tr>
                <th style="width:34px">SN</th>
                <th>Student Name</th>
                <th style="width:76px">Prem</th>
                <th style="width:72px">Class</th>
                <th style="width:88px">Phone</th>
                <th style="width:86px">Fee</th>
                <th class="money" style="width:78px">Expected</th>
                <th class="money" style="width:78px">Paid</th>
                <th class="money" style="width:78px">Debt</th>
                <th style="width:66px">Status</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot>
              <tr>
                <td colspan="6"><strong>Subtotal (${sec.items.length})</strong></td>
                <td class="money"><strong>${escapeHtml(money.format(secExpected))}</strong></td>
                <td class="money"><strong>${escapeHtml(money.format(secPaid))}</strong></td>
                <td class="money"><strong>${escapeHtml(money.format(secDebt))}</strong></td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </section>
      `;
    }).join("") : `<p class="empty">No students found for the selected route.</p>`;

    const html = `
      <!doctype html>
      <html>
        <head>
          <title>${escapeHtml(selectedTitle)} - ${year}</title>
          <style>
            @page { size: A4 portrait; margin: 12mm; }
            * { box-sizing: border-box; }
            body { margin: 0; font-family: Arial, Helvetica, sans-serif; color: #0f172a; font-size: 11px; }
            .doc-header { display: flex; justify-content: space-between; align-items: center; gap: 14px; border-bottom: 2px solid #0f766e; padding-bottom: 10px; margin-bottom: 14px; }
            .doc-header h1 { margin: 0 0 3px; font-size: 16px; color: #0f172a; }
            .doc-header p { margin: 2px 0; color: #475569; font-size: 11px; }
            .doc-header img { width: 58px; height: 58px; object-fit: contain; border: 1px solid #cbd5e1; padding: 3px; border-radius: 6px; }
            .doc-meta { display: flex; justify-content: space-between; margin-bottom: 12px; padding: 8px 10px; background: #f0fdfa; border: 1px solid #99f6e4; border-radius: 6px; font-weight: 700; }
            .route-section { margin-bottom: 16px; break-inside: avoid-page; }
            .route-section-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; padding: 6px 8px; background: #0f172a; color: #ffffff; border-radius: 4px; }
            .route-section-head h3 { margin: 0; font-size: 12px; }
            table { width: 100%; border-collapse: collapse; }
            th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: left; vertical-align: top; }
            th { background: #f1f5f9; font-weight: 700; font-size: 10px; text-transform: uppercase; }
            td.money, th.money { text-align: right; white-space: nowrap; }
            tfoot td { background: #f8fafc; }
            tr { page-break-inside: avoid; }
          </style>
        </head>
        <body>
          <header class="doc-header">
            <div>
              <h1>${escapeHtml(currentSchool?.name || "School")} — ${escapeHtml(selectedTitle)}</h1>
              <p>${[currentSchool?.region, currentSchool?.district, currentSchool?.phone].filter(Boolean).map(escapeHtml).join(" | ")}</p>
              <p>Academic Year: ${escapeHtml(String(year))} | Printed: ${escapeHtml(new Date().toLocaleDateString("en-GB"))}</p>
            </div>
            ${safeImageUrl(currentSchool?.logoURL) ? `<img src="${escapeHtml(safeImageUrl(currentSchool.logoURL))}" alt="School logo" />` : ""}
          </header>
          <div class="doc-meta">
            <span>Total Students: ${totalStudentsCount}</span>
            <span>Expected: ${escapeHtml(money.format(totalExpected))}</span>
            <span>Paid: ${escapeHtml(money.format(totalPaid))}</span>
            <span>Debt: ${escapeHtml(money.format(totalDebt))}</span>
          </div>
          ${sectionHtml}
        </body>
      </html>
    `;
    const frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    document.body.appendChild(frame);
    const frameWindow = frame.contentWindow;
    const frameDocument = frameWindow?.document;
    if (!frameWindow || !frameDocument) {
      frame.remove();
      return;
    }
    frameDocument.open();
    frameDocument.write(html);
    frameDocument.close();
    setTimeout(() => {
      frameWindow.focus();
      frameWindow.print();
      setTimeout(() => frame.remove(), 1000);
    }, 250);
  }

  return (
    <Modal title={`Route student list PDF - ${year}`} onClose={onClose}>
      <div className="form-stack">
        <div className="route-pdf-toolbar">
          <label>
            Select Route
            <select value={pdfRouteFilter} onChange={(e) => setPdfRouteFilter(e.target.value)}>
              <option value="">All routes (Grouped)</option>
              {routes.map((route) => (
                <option key={route.id} value={route.id}>{route.routeCode} - {route.name}</option>
              ))}
              <option value="__unassigned__">Unassigned students</option>
            </select>
          </label>
          <button type="button" className="primary" onClick={printRoutePdf} disabled={totalStudentsCount === 0}>
            <Download size={17} /> Print / Save PDF
          </button>
        </div>
        <div className="route-pdf-preview-box">
          <div className="route-pdf-summary">
            <span>Students: <strong>{totalStudentsCount}</strong></span>
            <span>Expected: <strong>{money.format(totalExpected)}</strong></span>
            <span>Paid: <strong>{money.format(totalPaid)}</strong></span>
            <span>Debt: <strong>{money.format(totalDebt)}</strong></span>
          </div>
          {sections.length === 0 ? (
            <p className="empty-inline">No students match the selected route filter.</p>
          ) : sections.map((sec) => (
            <div className="route-pdf-section" key={sec.key}>
              <div className="route-pdf-section-title">
                <strong>{sec.title}</strong>
                <span>{sec.subtitle}</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>SN</th>
                      <th>Student</th>
                      <th>Prem</th>
                      <th>Class</th>
                      <th>Phone</th>
                      <th>Fee</th>
                      <th>Expected</th>
                      <th>Paid</th>
                      <th>Debt</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sec.items.map((item, idx) => (
                      <tr key={item.id}>
                        <td>{idx + 1}</td>
                        <td>{item.name}</td>
                        <td>{item.admission || "-"}</td>
                        <td>{item.classLabel}</td>
                        <td>{item.phone || "-"}</td>
                        <td>{item.feeLabel}</td>
                        <td className="money-cell">{money.format(item.expected)}</td>
                        <td className="money-cell">{money.format(item.paid)}</td>
                        <td className="money-cell">{money.format(item.balance)}</td>
                        <td><span className={`status-pill ${reportStatusClassName(item.status)}`}>{item.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

export function RoutesManager({ schoolId, year, profile, currentSchool }) {
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: feeNames, loading: feeNamesLoading } = useScoped("feeNames", schoolId, year, "name");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const routesFetching = classesLoading || studentsLoading || feeNamesLoading || feeTypesLoading || paymentsLoading;

  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [classFilter, setClassFilter] = useState("");
  const [routeFilter, setRouteFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [targetRouteId, setTargetRouteId] = useState("");
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pdfModalOpen, setPdfModalOpen] = useState(false);

  const routes = useMemo(
    () => schoolRoutesForYear(currentSchool, year),
    [currentSchool, year],
  );
  const routeById = useMemo(
    () => new Map(routes.map((route) => [route.id, route])),
    [routes],
  );
  const orderedClasses = useMemo(
    () => [...classes].sort((a, b) => classOrderValue(a) - classOrderValue(b) || String(a.name || "").localeCompare(String(b.name || ""))),
    [classes],
  );
  const indexes = useMemo(
    () => buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames),
    [classes, feeTypes, payments, feeNames],
  );
  const hasAnyRouteAssignedFee = useMemo(
    () => feeNames.some((fn) => fn.assignRoutes) || feeTypes.some((ft) => ft.assignRoutes),
    [feeNames, feeTypes],
  );

  useEffect(() => {
    setSelectedIds(new Set());
    setMessage("");
    setError("");
  }, [schoolId, year]);

  const routeStudents = useMemo(() => {
    const list = [];
    for (const student of students) {
      if (!isActiveStudent(student)) continue;
      const studentFees = getStudentFeeTypesIndexed(indexes, student);
      const routeFees = studentFees.filter((fee) => !fee.isSuspended && feeRequiresRoute(fee, indexes.feeNameById));
      if (routeFees.length === 0) continue;
      let expected = 0;
      let paid = 0;
      const feeLabels = [];
      routeFees.forEach((fee) => {
        const feeAmt = Number(fee.amount || 0);
        expected += feeAmt;
        paid += indexes.paidByStudentFeeKey.get(`${student.id}|${fee.id}`) || 0;
        const name = indexes.feeNameById.get(fee.feeNameId)?.name || fee.name || "Fee";
        if (!feeLabels.includes(name)) feeLabels.push(name);
      });
      const balance = Math.max(expected - paid, 0);
      const status = expected > 0 && paid >= expected ? "Paid" : paid > 0 ? "Partial" : "Unpaid";
      const matchedRoute = resolveStudentRoute(student, routes);
      const assignedRoute = matchedRoute || (
        student.routeId && student.routeName
          ? { id: student.routeId, routeCode: student.routeCode || "Route", name: student.routeName }
          : null
      );
      const studentClass = indexes.classById.get(student.classId);
      list.push({
        id: student.id,
        student,
        name: student.fullName || "-",
        admission: student.admissionNumber || "",
        phone: student.phone || "",
        classId: student.classId || "",
        classOrder: classOrderValue(studentClass),
        classLabel: `${studentClass?.name || "-"}-${student.stream || "A"}`,
        feeLabel: feeLabels.join(", "),
        expected,
        paid,
        balance,
        status,
        routeId: assignedRoute ? assignedRoute.id : "",
        route: assignedRoute,
        routeLabel: assignedRoute ? `${assignedRoute.routeCode} - ${assignedRoute.name}` : "Unassigned",
      });
    }
    list.sort((a, b) => a.classOrder - b.classOrder || String(a.name).localeCompare(String(b.name)));
    return list;
  }, [students, indexes, routes]);

  const filteredRows = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return routeStudents.filter((row) => {
      if (classFilter && row.classId !== classFilter) return false;
      if (routeFilter === "__unassigned__" && row.route) return false;
      if (routeFilter && routeFilter !== "__unassigned__" && row.routeId !== routeFilter) return false;
      if (statusFilter && row.status !== statusFilter) return false;
      if (q) {
        const haystack = `${row.name} ${row.admission} ${row.phone} ${row.routeLabel}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [routeStudents, classFilter, routeFilter, statusFilter, deferredSearch]);

  const assignedCount = useMemo(() => routeStudents.filter((r) => Boolean(r.route)).length, [routeStudents]);
  const unassignedCount = routeStudents.length - assignedCount;
  const paidCount = useMemo(() => routeStudents.filter((r) => r.status === "Paid").length, [routeStudents]);

  function toggleStudentSelection(row) {
    setError("");
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(row.id)) next.delete(row.id);
      else next.add(row.id);
      return next;
    });
  }

  const allVisibleSelected = filteredRows.length > 0 && filteredRows.every((row) => selectedIds.has(row.id));

  function toggleSelectAllVisible() {
    setError("");
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        filteredRows.forEach((row) => next.delete(row.id));
      } else {
        filteredRows.forEach((row) => next.add(row.id));
      }
      return next;
    });
  }

  async function assignSelectedToRoute() {
    setError("");
    setMessage("");
    const route = routeById.get(targetRouteId);
    if (!route) {
      setError("Select a route first.");
      return;
    }
    const chosenRows = routeStudents.filter((row) => selectedIds.has(row.id));
    if (chosenRows.length === 0) {
      setError("Select at least one student using the checkboxes.");
      return;
    }
    const toUpdate = chosenRows.filter((row) => row.routeId !== route.id);
    if (toUpdate.length === 0) {
      setMessage(`Selected students are already assigned to ${route.routeCode} - ${route.name}.`);
      return;
    }
    const changedCount = toUpdate.filter((row) => Boolean(row.routeId)).length;
    setBusy(true);
    try {
      for (let i = 0; i < toUpdate.length; i += 450) {
        const batch = writeBatch(db);
        toUpdate.slice(i, i + 450).forEach((row) => {
          batch.update(doc(db, "students", row.id), {
            routeId: route.id,
            routeCode: route.routeCode,
            routeName: route.name,
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      recordActivity({
        action: "routes.students_assigned",
        actor: profile,
        schoolId,
        entity: "students",
        details: { routeId: route.id, routeCode: route.routeCode, routeName: route.name, count: toUpdate.length, changedCount, year: Number(year) },
      });
      setSelectedIds(new Set());
      setMessage(
        changedCount > 0
          ? `Assigned ${toUpdate.length} student(s) to ${route.routeCode} - ${route.name} (${changedCount} changed from previous route).`
          : `Assigned ${toUpdate.length} student(s) to ${route.routeCode} - ${route.name}.`,
      );
    } catch (err) {
      setError(err?.message || "Failed to assign students to route.");
    } finally {
      setBusy(false);
    }
  }

  async function changeSingleStudentRoute(row, nextRouteId) {
    if (!row || busy) return;
    if (!nextRouteId) {
      return unassignStudents([row]);
    }
    const route = routeById.get(nextRouteId);
    if (!route || row.routeId === route.id) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await updateDoc(doc(db, "students", row.id), {
        routeId: route.id,
        routeCode: route.routeCode,
        routeName: route.name,
        updatedAt: serverTimestamp(),
      });
      recordActivity({
        action: row.routeId ? "routes.student_changed" : "routes.student_assigned",
        actor: profile,
        schoolId,
        entity: "students",
        entityId: row.id,
        details: {
          studentName: row.name,
          fromRouteId: row.routeId || "",
          toRouteId: route.id,
          routeCode: route.routeCode,
          routeName: route.name,
          year: Number(year),
        },
      });
      setMessage(`${row.routeId ? "Changed" : "Assigned"} ${row.name} to ${route.routeCode} - ${route.name}.`);
    } catch (err) {
      setError(err?.message || "Failed to update student route.");
    } finally {
      setBusy(false);
    }
  }

  async function unassignStudents(targetRows) {
    const valid = targetRows.filter((row) => Boolean(row.routeId));
    if (valid.length === 0) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      for (let i = 0; i < valid.length; i += 450) {
        const batch = writeBatch(db);
        valid.slice(i, i + 450).forEach((row) => {
          batch.update(doc(db, "students", row.id), {
            routeId: "",
            routeCode: "",
            routeName: "",
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      recordActivity({
        action: "routes.students_unassigned",
        actor: profile,
        schoolId,
        entity: "students",
        details: { count: valid.length, year: Number(year) },
      });
      setSelectedIds((prev) => {
        const next = new Set(prev);
        valid.forEach((row) => next.delete(row.id));
        return next;
      });
      setMessage(`Removed route assignment from ${valid.length} student(s).`);
    } catch (err) {
      setError(err?.message || "Failed to unassign route.");
    } finally {
      setBusy(false);
    }
  }

  const selectedRows = routeStudents.filter((row) => selectedIds.has(row.id));
  const selectedAssignedRows = selectedRows.filter((row) => Boolean(row.routeId));

  return (
    <section className="routes-page">
      <div className="payment-summary-strip payroll-summary-strip">
        <div>
          <span>Route students</span>
          <strong>{routeStudents.length}</strong>
        </div>
        <div>
          <span>Assigned</span>
          <strong>{assignedCount}</strong>
        </div>
        <div>
          <span>Unassigned</span>
          <strong>{unassignedCount}</strong>
        </div>
        <div>
          <span>Route fee paid</span>
          <strong>{paidCount}</strong>
        </div>
      </div>

      {!hasAnyRouteAssignedFee && (
        <p className="notice">
          No fees have route assignment enabled yet. Go to <strong>Setup -&gt; Add fees</strong> and tick <em>Assign routes to this fee</em>.
        </p>
      )}
      {routes.length === 0 && (
        <p className="notice">
          No routes have been created for {year}. Go to <strong>Setup -&gt; Add route</strong> to create Route One, Route Two, etc.
        </p>
      )}

      <Panel
        title={`Route students & assignment - ${year}`}
        actions={(
          <button type="button" className="primary" onClick={() => setPdfModalOpen(true)} disabled={!schoolId || routeStudents.length === 0}>
            <Download size={17} /> Download Route PDF
          </button>
        )}
      >
        <div className="routes-filter-grid">
          <div className="search">
            <Search size={16} />
            <input placeholder="Search student, Prem, phone or route" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select aria-label="Class" value={classFilter} onChange={(e) => setClassFilter(e.target.value)}>
            <option value="">All classes</option>
            {orderedClasses.map((classItem) => (
              <option key={classItem.id} value={classItem.id}>{classItem.name || "-"}</option>
            ))}
          </select>
          <select aria-label="Route filter" value={routeFilter} onChange={(e) => setRouteFilter(e.target.value)}>
            <option value="">All routes</option>
            <option value="__unassigned__">Unassigned only</option>
            {routes.map((route) => (
              <option key={route.id} value={route.id}>{route.routeCode} - {route.name}</option>
            ))}
          </select>
          <select aria-label="Fee status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All fee statuses</option>
            <option value="Paid">Paid</option>
            <option value="Partial">Partial</option>
            <option value="Unpaid">Unpaid</option>
          </select>
        </div>

        <div className="routes-bulk-bar">
          <label className="checkbox-line routes-select-all">
            <input
              type="checkbox"
              className="route-row-checkbox"
              checked={allVisibleSelected}
              disabled={filteredRows.length === 0 || busy}
              onChange={toggleSelectAllVisible}
            />
            <span>Select all ({filteredRows.length})</span>
          </label>
          <select
            aria-label="Target route"
            value={targetRouteId}
            onChange={(e) => {
              setTargetRouteId(e.target.value);
              setError("");
            }}
          >
            <option value="">Select route name to assign...</option>
            {routes.map((route) => (
              <option key={route.id} value={route.id}>{route.name} ({route.routeCode})</option>
            ))}
          </select>
          <button
            type="button"
            className="primary"
            disabled={!targetRouteId || selectedIds.size === 0 || busy}
            onClick={assignSelectedToRoute}
          >
            {busy ? <Loader small /> : <Check size={17} />} Assign / Change ({selectedIds.size})
          </button>
          {selectedAssignedRows.length > 0 && (
            <button
              type="button"
              className="action-button danger-button"
              disabled={busy}
              onClick={() => unassignStudents(selectedAssignedRows)}
            >
              Unassign selected ({selectedAssignedRows.length})
            </button>
          )}
          {selectedIds.size > 0 && (
            <button
              type="button"
              className="action-button secondary-button"
              disabled={busy}
              onClick={() => setSelectedIds(new Set())}
            >
              Clear ({selectedIds.size})
            </button>
          )}
        </div>

        {message && <p className="success">{message}</p>}
        {error && <p className="error">{error}</p>}

        <DataTable
          columns={["Select", "Student", "Class", "Route Fee", "Expected", "Paid", "Debt", "Fee Status", "Assigned Route", "Change / Action"]}
          items={filteredRows}
          emptyText="No students with a route-assigned fee found."
          loading={routesFetching}
          loadingText="Loading transport routes..."
          getSortValue={(row, colIndex) => {
            if (colIndex === 0) return selectedIds.has(row.id) ? 0 : 1;
            if (colIndex === 1) return row.name;
            if (colIndex === 2) return row.classOrder;
            if (colIndex === 3) return row.feeLabel;
            if (colIndex === 4) return row.expected;
            if (colIndex === 5) return row.paid;
            if (colIndex === 6) return row.balance;
            if (colIndex === 7) return row.status;
            if (colIndex === 8) return row.routeLabel;
            return "";
          }}
          renderRow={(row) => {
            const checked = selectedIds.has(row.id);
            const selectedInlineRouteId = routeById.has(row.routeId) ? row.routeId : "";
            return [
              <input
                type="checkbox"
                className="route-row-checkbox"
                checked={checked}
                disabled={busy}
                title={`Select ${row.name}`}
                onChange={() => toggleStudentSelection(row)}
              />,
              <div>
                <strong>{row.name}</strong>
                {row.admission ? <div className="muted" style={{ fontSize: "12px" }}>Prem: {row.admission}</div> : null}
              </div>,
              row.classLabel,
              row.feeLabel,
              <span className="money-cell">{money.format(row.expected)}</span>,
              <span className="money-cell">{money.format(row.paid)}</span>,
              <span className="money-cell">{money.format(row.balance)}</span>,
              <span className={`status-pill ${reportStatusClassName(row.status)}`}>{row.status}</span>,
              row.route ? (
                <span className="route-badge">{row.route.name} ({row.route.routeCode})</span>
              ) : (
                <span className="status-pill status-disabled">Unassigned</span>
              ),
              <div className="row-actions">
                <select
                  className="route-inline-select"
                  aria-label={`Route for ${row.name}`}
                  value={selectedInlineRouteId}
                  disabled={busy || routes.length === 0}
                  onChange={(e) => changeSingleStudentRoute(row, e.target.value)}
                >
                  <option value="">{row.route ? "-- Remove route --" : "Select route name..."}</option>
                  {routes.map((route) => (
                    <option key={route.id} value={route.id}>{route.name} ({route.routeCode})</option>
                  ))}
                </select>
              </div>,
            ];
          }}
        />
      </Panel>

      <RoutePdfPreviewModal
        open={pdfModalOpen}
        routes={routes}
        routeRows={routeStudents}
        initialRouteId={routeFilter}
        currentSchool={currentSchool}
        year={year}
        onClose={() => setPdfModalOpen(false)}
      />
    </section>
  );
}

