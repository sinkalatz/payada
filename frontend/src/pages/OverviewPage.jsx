import React, { useMemo } from "react";
import { BadgeDollarSign, Banknote, Building2, ShieldCheck, Sparkles, UsersRound } from "lucide-react";
import { collection } from "../services/dbClient";
import { Loader, Stat, Panel, ListSkeleton } from "../components/UiPrimitives";
import {
  money,
  compareValues,
  dateInputValue,
  isActiveStudent,
  buildSchoolFeeIndexes,
  getStudentFeeTypesIndexed,
  useScoped,
} from "../utils/appHelpers";

export function Overview({ schoolId, year, currentSchool = null }) {
  const { items: classes, loading: classesLoading } = useScoped("classes", schoolId, year, "name");
  const { items: students, loading: studentsLoading } = useScoped("students", schoolId, year, "fullName");
  const { items: payments, loading: paymentsLoading } = useScoped("payments", schoolId, year, "paidAt");
  const { items: feeTypes, loading: feeTypesLoading } = useScoped("feeTypes", schoolId, year, "name");
  const { items: feeNames, loading: feeNamesLoading } = useScoped("feeNames", schoolId, year, "name");
  const {
    activeStudents,
    activePayments,
    totalCollected,
    expected,
    outstanding,
    collectionRate,
    recentPayments,
    classSummaries,
    feeNameSummaries,
    studentNameById,
    feeTypeNameById,
  } = useMemo(() => {
    const indexes = buildSchoolFeeIndexes(classes, feeTypes, payments, feeNames);
    const activeStudents = students.filter(isActiveStudent);
    const activeStudentIds = new Set(activeStudents.map((s) => s.id));
    const activePayments = payments.filter((p) => activeStudentIds.has(p.studentId));
    const totalCollected = activePayments.reduce((sum, item) => sum + Number(item.amount || 0), 0);

    const expectedByClassKey = new Map();
    const collectedByClassKey = new Map();
    const studentsCountByClassKey = new Map();
    const expectedByFeeNameId = new Map();
    const collectedByFeeNameId = new Map();
    const collectedWithoutFeeName = new Map();

    let expected = 0;
    const studentNameById = new Map();
    students.forEach((s) => studentNameById.set(s.id, s.fullName || "Student"));
    const feeTypeNameById = new Map();
    feeTypes.forEach((f) => feeTypeNameById.set(f.id, f.name || "-"));

    activeStudents.forEach((student) => {
      const classKey = indexes.classKeyById.get(student.classId) || "";
      if (classKey) studentsCountByClassKey.set(classKey, (studentsCountByClassKey.get(classKey) || 0) + 1);
      const fees = getStudentFeeTypesIndexed(indexes, student);
      let studentExpected = 0;
      fees.forEach((fee) => {
        const amt = Number(fee.amount || 0);
        studentExpected += amt;
        if (fee.feeNameId) {
          expectedByFeeNameId.set(fee.feeNameId, (expectedByFeeNameId.get(fee.feeNameId) || 0) + amt);
        }
      });
      expected += studentExpected;
      if (classKey) {
        expectedByClassKey.set(classKey, (expectedByClassKey.get(classKey) || 0) + studentExpected);
      }
      const studentPaid = indexes.paidByStudentId.get(student.id) || 0;
      if (classKey && studentPaid > 0) {
        collectedByClassKey.set(classKey, (collectedByClassKey.get(classKey) || 0) + studentPaid);
      }
    });

    activePayments.forEach((payment) => {
      const amt = Number(payment.amount || 0);
      const feeType = indexes.feeTypeById.get(payment.feeTypeId);
      if (feeType?.feeNameId) {
        collectedByFeeNameId.set(feeType.feeNameId, (collectedByFeeNameId.get(feeType.feeNameId) || 0) + amt);
      } else if (feeType) {
        const key = `fee-type-${feeType.id}`;
        const existing = collectedWithoutFeeName.get(key) || {
          id: key,
          name: feeType.name || payment.feeTypeName || "Fee",
          expected: 0,
          collected: 0,
          rate: 100,
        };
        existing.collected += amt;
        collectedWithoutFeeName.set(key, existing);
      }
    });

    const outstanding = Math.max(expected - totalCollected, 0);
    const collectionRate = expected > 0 ? Math.min((totalCollected / expected) * 100, 100) : 0;
    const recentPayments = [...activePayments]
      .sort((a, b) => compareValues(b.paidAt, a.paidAt))
      .slice(0, 5);

    const seenClassKeys = new Set();
    const classSummaries = classes
      .filter((c) => {
        const key = String(c.name || "").trim().toLowerCase();
        if (!key || seenClassKeys.has(key)) return true;
        seenClassKeys.add(key);
        return true;
      })
      .map((classItem) => {
        const classKey = indexes.classKeyById.get(classItem.id) || "";
        const studentCount = classKey ? (studentsCountByClassKey.get(classKey) || 0) : 0;
        const classExpected = classKey ? (expectedByClassKey.get(classKey) || 0) : 0;
        const classCollected = classKey ? (collectedByClassKey.get(classKey) || 0) : 0;
        return {
          id: classItem.id,
          name: classItem.name || "-",
          students: studentCount,
          expected: classExpected,
          collected: classCollected,
          rate: classExpected > 0 ? Math.min((classCollected / classExpected) * 100, 100) : 0,
        };
      })
      .sort((a, b) => b.expected - a.expected)
      .slice(0, 6);

    const feeNameSummaries = feeNames
      .map((feeName) => {
        const expectedByFeeName = expectedByFeeNameId.get(feeName.id) || 0;
        const collectedByFeeName = collectedByFeeNameId.get(feeName.id) || 0;
        return {
          id: feeName.id,
          name: feeName.name || "Fee",
          expected: expectedByFeeName,
          collected: collectedByFeeName,
          rate: expectedByFeeName > 0 ? Math.min((collectedByFeeName / expectedByFeeName) * 100, 100) : 0,
        };
      })
      .filter((item) => item.expected > 0 || item.collected > 0)
      .sort((a, b) => b.expected - a.expected);

    collectedWithoutFeeName.forEach((item) => feeNameSummaries.push(item));

    return {
      activeStudents,
      activePayments,
      totalCollected,
      expected,
      outstanding,
      collectionRate,
      recentPayments,
      classSummaries,
      feeNameSummaries,
      studentNameById,
      feeTypeNameById,
    };
  }, [classes, feeNames, feeTypes, payments, students]);
  const loading = classesLoading || studentsLoading || paymentsLoading || feeTypesLoading || feeNamesLoading;

  if (!schoolId) {
    return (
      <section className="overview-page">
        <Panel title="School Status">
          <p className="notice">Select a school from the top bar to view its dashboard status.</p>
        </Panel>
      </section>
    );
  }

  return (
    <section className="overview-page">
      <div className="overview-hero">
        <div>
          <span><Sparkles size={16} /> {currentSchool?.name ? `${currentSchool.name} · ` : ""}Academic year {year}</span>
          <h2>Financial snapshot</h2>
          <p>{loading ? <span className="loading-inline"><Loader small /> Loading school records...</span> : `${activeStudents.length} active students across ${classes.length} classes.`}</p>
        </div>
        <div className="overview-meter" style={{ "--progress": `${collectionRate}%` }}>
          <strong>{collectionRate.toFixed(0)}%</strong>
          <span>Collected</span>
        </div>
      </div>

      <section className="grid stats-grid">
        {loading && activeStudents.length === 0 && classes.length === 0 ? (
          Array.from({ length: 5 }).map((_, idx) => (
            <article key={idx} className={`stat sk-stat-card ${idx < 3 ? "stat-amount" : ""}`} aria-hidden="true">
              <div className="sk-box sk-icon" />
              <div className="sk-box sk-line sk-w-45" />
              <div className="sk-box sk-line sk-line-lg sk-w-65" />
            </article>
          ))
        ) : (
          <>
            <Stat title="Expected fees" value={money.format(expected)} icon={BadgeDollarSign} hint={`${feeTypes.length} configured fees across ${classes.length} classes`} variant="amount" />
            <Stat title="Total collected" value={money.format(totalCollected)} icon={Banknote} hint={`${activePayments.length} recorded receipts`} variant="amount" />
            <Stat title="Outstanding balance" value={money.format(outstanding)} icon={ShieldCheck} hint={`${collectionRate.toFixed(1)}% collection rate`} variant="amount" />
            <Stat title="Active students" value={activeStudents.length} icon={UsersRound} hint={`${students.length - activeStudents.length} inactive`} />
            <Stat title="Classes & fees" value={`${classes.length} / ${feeTypes.length}`} icon={Building2} hint={`Academic year ${year}`} />
          </>
        )}
      </section>

      <section className="overview-grid">
        <Panel title="Collection by class">
          {loading && classSummaries.length === 0 ? (
            <ListSkeleton rows={4} label="Loading class summary..." />
          ) : classSummaries.length === 0 ? <p className="empty-inline">No class data yet.</p> : (
            <div className="class-progress-list">
              {classSummaries.map((item) => (
                <div className="class-progress-row" key={item.id}>
                  <div>
                    <strong>{item.name}</strong>
                    <span>{item.students} students - {money.format(item.collected)} / {money.format(item.expected)}</span>
                  </div>
                  <div className="progress-track"><span style={{ width: `${item.rate}%` }} /></div>
                  <b>{item.rate.toFixed(0)}%</b>
                </div>
              ))}
            </div>
          )}
        </Panel>
        <div className="overview-side-stack">
          <Panel title="Fee name collection">
            {loading && feeNameSummaries.length === 0 ? (
              <ListSkeleton rows={3} label="Loading fee collections..." />
            ) : feeNameSummaries.length === 0 ? <p className="empty-inline">No fee name collection data yet.</p> : (
              <div className="class-progress-list overview-overflow-card">
                {feeNameSummaries.map((item) => (
                  <div className="class-progress-row" key={item.id}>
                    <div>
                      <strong>{item.name}</strong>
                      <span>{money.format(item.collected)} / {money.format(item.expected)}</span>
                    </div>
                    <div className="progress-track"><span style={{ width: `${item.rate}%` }} /></div>
                    <b>{item.rate.toFixed(0)}%</b>
                  </div>
                ))}
              </div>
            )}
          </Panel>
          <Panel title="Recent payments">
            {loading && recentPayments.length === 0 ? (
              <ListSkeleton rows={4} label="Loading recent payments..." />
            ) : recentPayments.length === 0 ? <p className="empty-inline">No payments recorded yet.</p> : (
              <div className="recent-payment-list overview-overflow-card">
                {recentPayments.map((payment) => (
                  <div className="recent-payment-row" key={payment.id}>
                    <span><Banknote size={16} /></span>
                    <div>
                      <strong>{studentNameById.get(payment.studentId) || "Student"}</strong>
                      <small>{payment.feeTypeName || feeTypeNameById.get(payment.feeTypeId) || "-"} - {dateInputValue(payment.paidAt) || "-"}</small>
                    </div>
                    <b>{money.format(Number(payment.amount || 0))}</b>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </section>
    </section>
  );
}

