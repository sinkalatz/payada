import React, { useEffect, useMemo, useState } from "react";
import { ArrowRight, BadgeDollarSign, Banknote, Check, CheckCircle2, CircleDollarSign, Copy, Download, FileDown, Landmark, Pencil, Plus, Printer, ReceiptText, Search, SlidersHorizontal, Sparkles, Trash2, UserCheck, UsersRound, UserX, Wallet, X } from "lucide-react";
import { Timestamp, addDoc, collection, db, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from "../services/dbClient";
import { PayrollPrintSetup } from "../components/PayrollPrintSetup";
import { Loader, Modal, Panel, DataTable } from "../components/UiPrimitives";
import { PAYROLL_PRINT_SETTING_SUFFIX, amountToWords, buildFullPayrollPrintHtml, buildSalarySlipsPrintHtml, buildSlipReference, normalizePayrollPrintSetup, resolveThemeColors } from "../services/payrollPrint";
import {
  money,
  todayDate,
  monthOptions,
  capitalizeEach,
  logoFileToDataUrl,
  recordActivity,
  useCollection,
  dateInputValue,
  dateFromValue,
  formatDate,
  safeImageUrl,
  safeExcelRows,
  commitFirestoreWrites,
  copySchoolSetupBetweenYears,
  useScoped,
} from "../utils/appHelpers";

const payrollStatusLabels = {
  pending: "Pending",
  paid: "Paid",
};

const salarySetupTypes = {
  allowance: "Allowance",
  deduction: "Deduction",
};

const loanStatusLabels = {
  active: "Active",
  closed: "Closed",
};

function blankPayrollForm() {
  const now = new Date();
  return {
    employeeId: "",
    staffName: "",
    role: "",
    month: monthOptions[now.getMonth()],
    basicSalary: "",
    allowances: "",
    deductions: "",
    status: "pending",
    paidDate: todayDate(),
    notes: "",
  };
}

function payrollGross(record) {
  return Number(record?.basicSalary || 0) + Number(record?.allowances || 0);
}

function payrollRawNet(record) {
  return payrollGross(record) - Number(record?.deductions || 0);
}

function payrollNet(record) {
  return Math.max(payrollRawNet(record), 0);
}

function blankEmployeeForm() {
  return {
    firstName: "",
    secondName: "",
    lastName: "",
    fullName: "",
    sex: "",
    birthDate: "",
    staffId: "",
    employeeNo: "",
    role: "",
    department: "",
    hireDate: "",
    employmentType: "Permanent",
    employmentEndDate: "",
    phone: "",
    bankName: "",
    bankFullName: "",
    bankAccount: "",
    tin: "",
    basicSalary: "",
    status: "active",
  };
}

function normalizeSingleName(value) {
  const compact = String(value || "").replace(/\s+/g, "");
  if (!compact) return "";
  return compact.charAt(0).toUpperCase() + compact.slice(1).toLowerCase();
}

function hasWhitespace(value) {
  return /\s/.test(String(value || ""));
}

function digitsOnly(value, maxLength) {
  return String(value || "").replace(/\D/g, "").slice(0, maxLength);
}

function formatTin(value) {
  const digits = digitsOnly(value, 9);
  return [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 9)].filter(Boolean).join("-");
}

function formatPayrollPhone(value) {
  const digits = digitsOnly(value, 12);
  if (digits.length <= 10) {
    return [digits.slice(0, 4), digits.slice(4, 7), digits.slice(7, 10)].filter(Boolean).join("-");
  }
  return digits;
}

function parsePayrollMoney(value) {
  const cleaned = String(value || "").replace(/,/g, "");
  const [whole = "", decimal = ""] = cleaned.split(".");
  const wholeDigits = whole.replace(/\D/g, "");
  const decimalDigits = decimal.replace(/\D/g, "").slice(0, 2);
  const numericText = `${wholeDigits || "0"}.${decimalDigits.padEnd(2, "0")}`;
  return Number(numericText);
}

function formatPayrollMoneyInput(value) {
  const cleaned = String(value || "").replace(/,/g, "");
  const hadDecimal = cleaned.includes(".");
  const [whole = "", decimal = ""] = cleaned.split(".");
  const wholeDigits = whole.replace(/\D/g, "");
  const decimalDigits = decimal.replace(/\D/g, "").slice(0, 2);
  const grouped = wholeDigits ? Number(wholeDigits).toLocaleString("en-US") : "";
  if (hadDecimal) return `${grouped || "0"}.${decimalDigits}`;
  return grouped;
}

function formatPayrollMoneyFinal(value) {
  const amount = parsePayrollMoney(value);
  return amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function blankSetupForm() {
  return {
    name: "",
    itemType: "allowance",
    calculation: "fixed",
    calcBase: "basic",
    amount: "",
    required: false,
  };
}

function blankBankForm() {
  return {
    name: "",
    acronym: "",
    itemType: "bank",
  };
}

function blankContributionForm() {
  return {
    name: "",
    acronym: "",
    contributionKind: "mandatory",
    calculation: "percent",
    calcBase: "basic",
    amount: "",
  };
}

function blankEmployeeContributionForm(employeeId = "") {
  return {
    employeeId,
    sourceContributionId: "manual",
    name: "",
    acronym: "",
    description: "",
    calculation: "fixed",
    calcBase: "basic",
    rate: "",
    amount: "",
  };
}

function blankLoanForm() {
  return {
    employeeId: "",
    lender: "",
    principal: "",
    monthlyDeduction: "",
    paidAmount: "",
    startDate: todayDate(),
    status: "active",
    notes: "",
  };
}

function employeeName(employees, employeeId, fallback = "-") {
  return employees.find((employee) => employee.id === employeeId)?.fullName || fallback;
}

function payrollMonthIndex(month) {
  const index = monthOptions.indexOf(month);
  return index === -1 ? 99 : index;
}

export function Payroll({ view, schoolId, year, profile, currentSchool, availableYears = [], schools = [], onNavigate }) {
  const { items: payrolls, loading: payrollLoading, error: payrollError } = useScoped("payrolls", schoolId, year, "month");
  const { items: employees, loading: employeesLoading, error: employeesError } = useCollection("payrollEmployees", [["schoolId", "==", schoolId || "__none__"]], "fullName", Boolean(schoolId));
  const { items: allSchoolSettings, loading: setupLoading, error: setupError } = useCollection("payrollSettings", [["schoolId", "==", schoolId || "__none__"]], "name", Boolean(schoolId));
  const { items: allEmployeeContributions, loading: employeeContributionsLoading, error: employeeContributionsError } = useCollection("payrollContributions", [["schoolId", "==", schoolId || "__none__"]], "name", Boolean(schoolId));
  const { items: allSchoolLoans, loading: loansLoading, error: loansError } = useCollection("payrollLoans", [["schoolId", "==", schoolId || "__none__"]], "lender", Boolean(schoolId));
  const payrollDataLoading = payrollLoading || employeesLoading || setupLoading || employeeContributionsLoading || loansLoading;

  const nextAcademicYear = Number(year) + 1;
  const nextYearIsAvailable = availableYears.includes(nextAcademicYear);
  const transferTargetSchools = useMemo(() => schools.filter((item) => item.id !== schoolId), [schools, schoolId]);

  const setupItems = useMemo(
    () => allSchoolSettings.filter((item) => Number(item.year) === Number(year)),
    [allSchoolSettings, year],
  );
  const nextYearSettings = useMemo(
    () => allSchoolSettings.filter((item) => Number(item.year) === nextAcademicYear),
    [allSchoolSettings, nextAcademicYear],
  );
  const previousYearSettings = useMemo(
    () => allSchoolSettings.filter((item) => Number(item.year) === Number(year) - 1),
    [allSchoolSettings, year],
  );
  const employeeContributions = useMemo(
    () => allEmployeeContributions.filter((item) => Number(item.year) === Number(year)),
    [allEmployeeContributions, year],
  );
  const previousYearEmployeeContributions = useMemo(
    () => allEmployeeContributions.filter((item) => Number(item.year) === Number(year) - 1),
    [allEmployeeContributions, year],
  );
  const loans = useMemo(
    () => allSchoolLoans.filter((item) => Number(item.year) === Number(year)),
    [allSchoolLoans, year],
  );
  const previousYearActiveLoans = useMemo(
    () => allSchoolLoans.filter((item) => Number(item.year) === Number(year) - 1 && item.status !== "closed" && Number(item.principal || 0) > Number(item.paidAmount || 0)),
    [allSchoolLoans, year],
  );

  const [form, setForm] = useState(blankPayrollForm());
  const [showManualPayrollModal, setShowManualPayrollModal] = useState(false);
  const [editingPayroll, setEditingPayroll] = useState(null);
  const [viewingPayroll, setViewingPayroll] = useState(null);
  const [generatePayrollDraft, setGeneratePayrollDraft] = useState(null);
  const [employeeForm, setEmployeeForm] = useState(blankEmployeeForm());
  const [showEmployeeForm, setShowEmployeeForm] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState(null);
  const [setupForm, setSetupForm] = useState(blankSetupForm());
  const [editingSetup, setEditingSetup] = useState(null);
  const [bankForm, setBankForm] = useState(blankBankForm());
  const [editingBank, setEditingBank] = useState(null);
  const [contributionForm, setContributionForm] = useState(blankContributionForm());
  const [showContributionForm, setShowContributionForm] = useState(false);
  const [showSavedContributions, setShowSavedContributions] = useState(false);
  const [editingContribution, setEditingContribution] = useState(null);
  const [employeeContributionForm, setEmployeeContributionForm] = useState(blankEmployeeContributionForm());
  const [employeeContributionTarget, setEmployeeContributionTarget] = useState(null);
  const [managingContribEmployee, setManagingContribEmployee] = useState(null);
  const [editingDirectContrib, setEditingDirectContrib] = useState(null);
  const [loanForm, setLoanForm] = useState(blankLoanForm());
  const [editingLoan, setEditingLoan] = useState(null);
  const [loanPaymentTarget, setLoanPaymentTarget] = useState(null);
  const [loanPaymentAmount, setLoanPaymentAmount] = useState("");
  const [search, setSearch] = useState("");
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [employeeStatusFilter, setEmployeeStatusFilter] = useState("all");
  const [payrollStatusFilter, setPayrollStatusFilter] = useState("all");
  const [selectedPayrollKeys, setSelectedPayrollKeys] = useState([]);
  const [loanSearch, setLoanSearch] = useState("");
  const [loanStatusFilter, setLoanStatusFilter] = useState("all");
  const [contribSearch, setContribSearch] = useState("");
  const [monthFilter, setMonthFilter] = useState(monthOptions[new Date().getMonth()]);
  const [downloadMonthFilter, setDownloadMonthFilter] = useState("all");
  const [selectedSlipId, setSelectedSlipId] = useState("");
  const [slipMonthFilter, setSlipMonthFilter] = useState(monthOptions[new Date().getMonth()]);
  const [slipPrintLayout, setSlipPrintLayout] = useState("single");
  const [formError, setFormError] = useState("");
  const [banner, setBanner] = useState(null);
  const [confirmState, setConfirmState] = useState(null);
  const [busyAction, setBusyAction] = useState(false);
  const [payrollTransferOpen, setPayrollTransferOpen] = useState(false);
  const [payrollTransferTargetId, setPayrollTransferTargetId] = useState("");

  useEffect(() => {
    if (!banner) return undefined;
    const timer = window.setTimeout(() => setBanner(null), 4000);
    return () => window.clearTimeout(timer);
  }, [banner]);

  function notify(type, text) {
    setBanner({ type, text });
  }

  const canWritePayroll = ["super_admin", "school_admin", "accountant"].includes(profile.role);
  const isSuperAdmin = profile.role === "super_admin";
  const activeEmployees = employees.filter((employee) => employee.status !== "inactive");
  const inactiveEmployees = employees.filter((employee) => employee.status === "inactive");
  const activeLoans = loans.filter((loan) => loan.status !== "closed");
  const yearBanks = setupItems.filter((item) => item.itemType === "bank");
  const fallbackBanks = useMemo(() => {
    const map = new Map();
    allSchoolSettings.filter((item) => item.itemType === "bank").forEach((item) => {
      const key = String(item.acronym || item.bankCode || item.shortName || item.name || "").trim().toUpperCase();
      if (key && !map.has(key)) map.set(key, item);
    });
    return [...map.values()];
  }, [allSchoolSettings]);
  const payrollBanks = yearBanks.length > 0 ? yearBanks : fallbackBanks;
  const salarySetupItems = setupItems.filter((item) => !["bank", "contribution", "print_layout"].includes(item.itemType));
  const savedContributionItems = setupItems.filter((item) => item.itemType === "contribution");
  const mandatoryContributionItems = savedContributionItems.filter((item) => item.contributionKind === "mandatory" || item.required);
  const savedPrintSetupDoc = useMemo(
    () => allSchoolSettings.find((item) => item.itemType === "print_layout" || item.id === `${schoolId}${PAYROLL_PRINT_SETTING_SUFFIX}`) || null,
    [allSchoolSettings, schoolId],
  );
  const printSetup = useMemo(
    () => normalizePayrollPrintSetup(savedPrintSetupDoc?.config || savedPrintSetupDoc || {}, currentSchool || {}),
    [savedPrintSetupDoc, currentSchool],
  );
  const slipTheme = useMemo(() => resolveThemeColors(printSetup.accentColor), [printSetup.accentColor]);
  const currentMonth = monthOptions[new Date().getMonth()];
  const selectedPayrollMonth = monthFilter || currentMonth;

  useEffect(() => {
    setSlipPrintLayout(printSetup.slipLayoutMode || "single");
  }, [schoolId, printSetup.slipLayoutMode]);

  useEffect(() => {
    setSelectedPayrollKeys([]);
  }, [selectedPayrollMonth, year]);

  function loanRemainingBalance(loan) {
    return Math.max(Number(loan.principal || 0) - Number(loan.paidAmount || 0), 0);
  }

  function employeeLoanItems(employeeId) {
    return activeLoans
      .filter((loan) => loan.employeeId === employeeId)
      .map((loan) => {
        const remaining = loanRemainingBalance(loan);
        const amount = Math.min(Number(loan.monthlyDeduction || 0), remaining);
        return {
          loanId: loan.id,
          lender: loan.lender || "Loan",
          amount,
          remainingBefore: remaining,
          remainingAfter: Math.max(remaining - amount, 0),
        };
      })
      .filter((item) => item.amount > 0);
  }

  function employeeLoanDeduction(employeeId) {
    return employeeLoanItems(employeeId).reduce((sum, item) => sum + Number(item.amount || 0), 0);
  }

  function setupBreakdownItems(type, basicSalary, grossSalary = basicSalary) {
    return setupItems
      .filter((item) => item.itemType === type && item.required)
      .map((item) => {
        const raw = Number(item.amount || 0);
        const calcBase = item.calcBase === "gross" ? Number(grossSalary || basicSalary || 0) : Number(basicSalary || 0);
        const computed = item.calculation === "percent" ? (calcBase * raw) / 100 : raw;
        return {
          id: item.id,
          name: item.name || type,
          calculation: item.calculation || "fixed",
          calcBase: item.calcBase || "basic",
          rate: raw,
          amount: Math.round(computed),
        };
      })
      .filter((item) => item.amount > 0);
  }

  function contributionAmountForEmployee(contribution, employee, grossSalaryOverride = null) {
    const amount = Number(contribution.amount ?? contribution.rate ?? 0);
    const basicSalary = Number(employee.basicSalary || 0);
    const grossSalary = grossSalaryOverride !== null
      ? Number(grossSalaryOverride)
      : basicSalary + setupBreakdownItems("allowance", basicSalary).reduce((sum, item) => sum + item.amount, 0);
    const baseSalary = contribution.calcBase === "gross" ? grossSalary : basicSalary;
    return Math.round(contribution.calculation === "percent" ? (baseSalary * amount) / 100 : amount);
  }

  function contributionValueLabel(item) {
    if (item.calculation === "percent") {
      return `${Number(item.amount || 0)}% of ${item.calcBase === "gross" ? "Gross" : "Basic"}`;
    }
    return money.format(item.amount || 0);
  }

  function contributionTypeLabel(item) {
    return item.contributionKind === "optional" ? "Optional" : "Mandatory";
  }

  function bankAcronym(bank) {
    return String(bank?.acronym || bank?.bankCode || bank?.shortName || bank?.bankShortName || bank?.bankName || bank?.name || "").trim().toUpperCase();
  }

  function contributionIdentities(item) {
    return [
      item.sourceContributionId && item.sourceContributionId !== "manual" ? item.sourceContributionId : "",
      item.id || "",
      item.acronym || "",
      item.name || "",
    ].map((value) => String(value).trim().toLowerCase()).filter(Boolean);
  }

  function employeeAssignedContributions(employee, grossSalaryOverride = null) {
    const basicSalary = Number(employee.basicSalary || 0);
    const grossSalary = grossSalaryOverride !== null
      ? Number(grossSalaryOverride)
      : basicSalary + setupBreakdownItems("allowance", basicSalary).reduce((sum, item) => sum + item.amount, 0);

    const directContributions = employeeContributions
      .filter((item) => item.employeeId === employee.id)
      .map((item) => {
        const linkedRule = item.sourceContributionId && item.sourceContributionId !== "manual"
          ? savedContributionItems.find((rule) => rule.id === item.sourceContributionId)
          : null;
        const isPercentLinked = (item.calculation === "percent" && Number(item.rate || 0) > 0) || linkedRule?.calculation === "percent";
        const computedAmount = isPercentLinked
          ? contributionAmountForEmployee(
            linkedRule || {
              calculation: "percent",
              calcBase: item.calcBase || "basic",
              amount: Number(item.rate || 0),
            },
            employee,
            grossSalary,
          )
          : Number(item.amount || 0);
        return {
          ...item,
          computedAmount,
          automatic: false,
        };
      });
    const automaticContributions = mandatoryContributionItems.map((item) => ({
      ...item,
      sourceContributionId: item.id,
      computedAmount: contributionAmountForEmployee(item, employee, grossSalary),
      automatic: true,
    }));
    return [...automaticContributions, ...directContributions];
  }

  function employeeContributionDeduction(employeeId) {
    const emp = employees.find((item) => item.id === employeeId);
    if (!emp) {
      return employeeContributions.filter((item) => item.employeeId === employeeId).reduce((sum, item) => sum + Number(item.amount || 0), 0);
    }
    return employeeAssignedContributions(emp).reduce((sum, item) => sum + Number(item.computedAmount || 0), 0);
  }

  function employeeContributionDisplay(employee) {
    const assignedContributions = employeeAssignedContributions(employee);
    const mandatoryTotal = assignedContributions.filter((item) => item.automatic).reduce((sum, item) => sum + item.computedAmount, 0);
    const directLabels = assignedContributions
      .filter((item) => !item.automatic)
      .map((item) => `${item.acronym || item.name}: ${money.format(item.computedAmount)}`);
    return [
      mandatoryTotal > 0 ? `Mandatory: ${money.format(mandatoryTotal)}` : "",
      ...directLabels,
    ].filter(Boolean).join(", ") || "-";
  }

  function payrollDraftForEmployee(employee, month) {
    const basicSalary = Number(employee.basicSalary || 0);
    const allowanceItems = setupBreakdownItems("allowance", basicSalary);
    const allowances = allowanceItems.reduce((sum, item) => sum + item.amount, 0);
    const grossSalary = basicSalary + allowances;
    const deductionItems = setupBreakdownItems("deduction", basicSalary, grossSalary);
    const contributionItems = employeeAssignedContributions(employee, grossSalary).map((item) => ({
      id: item.id || item.sourceContributionId || "",
      name: item.name || "Contribution",
      acronym: item.acronym || "",
      kind: item.automatic ? "mandatory" : "optional",
      amount: Number(item.computedAmount || 0),
    })).filter((item) => item.amount > 0);
    const loanItems = employeeLoanItems(employee.id);

    const deductions =
      deductionItems.reduce((sum, item) => sum + item.amount, 0)
      + contributionItems.reduce((sum, item) => sum + item.amount, 0)
      + loanItems.reduce((sum, item) => sum + item.amount, 0);

    return {
      employeeId: employee.id,
      staffName: employee.fullName || [employee.firstName, employee.secondName, employee.lastName].filter(Boolean).join(" "),
      employeeNo: employee.staffId || employee.employeeNo || "",
      tin: employee.tin || "",
      role: employee.role || "",
      department: employee.department || "",
      bankName: employee.bankName || "",
      bankAccount: employee.bankAccount || "",
      month,
      basicSalary,
      allowances,
      deductions,
      allowanceItems,
      deductionItems,
      contributionItems,
      loanItems,
      status: "pending",
      paidAt: null,
      paidDate: todayDate(),
      notes: "",
      generated: false,
    };
  }

  function reconcilePayrollBreakdown(record) {
    const targetAllowances = Number(record?.allowances || 0);
    const baseAllowances = Array.isArray(record?.allowanceItems)
      ? record.allowanceItems.map((item) => ({ ...item, amount: Number(item.amount || 0) })).filter((item) => item.amount > 0)
      : [];
    const baseAllowanceSum = baseAllowances.reduce((sum, item) => sum + item.amount, 0);
    let allowanceItems = baseAllowances;
    if (allowanceItems.length === 0 && targetAllowances > 0) {
      allowanceItems = [{ name: "Allowances", amount: targetAllowances }];
    } else if (targetAllowances > baseAllowanceSum) {
      allowanceItems = [...baseAllowances, { name: "Other / Adjusted Allowance", amount: targetAllowances - baseAllowanceSum }];
    } else if (targetAllowances < baseAllowanceSum) {
      allowanceItems = targetAllowances > 0 ? [{ name: "Adjusted Allowances", amount: targetAllowances }] : [];
    }

    const targetDeductions = Number(record?.deductions || 0);
    const baseDeductionItems = Array.isArray(record?.deductionItems)
      ? record.deductionItems.map((d) => ({ label: d.name || d.label || "Deduction", category: "deduction", amount: Number(d.amount || 0) })).filter((d) => d.amount > 0)
      : [];
    const baseContributionItems = Array.isArray(record?.contributionItems)
      ? record.contributionItems.map((c) => ({ label: `${c.acronym ? `${c.acronym} · ` : ""}${c.name || "Contribution"}`, category: "contribution", amount: Number(c.amount || 0) })).filter((c) => c.amount > 0)
      : [];
    const baseLoanItems = Array.isArray(record?.loanItems)
      ? record.loanItems.map((l) => ({ label: `Loan · ${l.lender || "Lender"}`, category: "loan", amount: Number(l.amount || 0), remainingAfter: l.remainingAfter })).filter((l) => l.amount > 0)
      : [];
    const combinedDeductions = [...baseDeductionItems, ...baseContributionItems, ...baseLoanItems];
    const combinedSum = combinedDeductions.reduce((sum, item) => sum + item.amount, 0);

    let deductionItems = combinedDeductions;
    if (deductionItems.length === 0 && targetDeductions > 0) {
      deductionItems = [{ label: "Total Deductions", category: "deduction", amount: targetDeductions }];
    } else if (targetDeductions > combinedSum) {
      deductionItems = [...combinedDeductions, { label: "Other / Adjusted Deduction", category: "deduction", amount: targetDeductions - combinedSum }];
    } else if (targetDeductions < combinedSum) {
      deductionItems = targetDeductions > 0 ? [{ label: "Adjusted Deductions", category: "deduction", amount: targetDeductions }] : [];
    }

    return { allowanceItems, deductionItems };
  }

  function payrollRowForEmployee(employee, month) {
    const savedRecord = payrolls.find((item) => item.employeeId === employee.id && item.month === month);
    return savedRecord ? { ...savedRecord, generated: true } : payrollDraftForEmployee(employee, month);
  }

  function paidDateValue(record) {
    return dateInputValue(record.paidAt) || record.paidDate || "";
  }

  function payrollDisplayStatus(record) {
    if (!record.generated) return "not_generated";
    if (record.status === "paid") return "paid";
    const paidDate = dateFromValue(record.paidAt) || dateFromValue(record.paidDate);
    if (paidDate && record.status !== "pending") {
      const today = new Date(`${todayDate()}T12:00:00`);
      return paidDate <= today ? "paid" : "pending";
    }
    if (record.status === "pending") return "pending";
    if (paidDate) {
      const today = new Date(`${todayDate()}T12:00:00`);
      return paidDate <= today ? "paid" : "pending";
    }
    return "pending";
  }

  function isPayrollLocked(record) {
    if (!record.generated) return false;
    const monthIndex = payrollMonthIndex(record.month);
    if (monthIndex === 99) return false;
    const now = new Date();
    const nowYear = now.getFullYear();
    const payrollYear = Number(record.year || year);
    const monthDistance = (nowYear - payrollYear) * 12 + now.getMonth() - monthIndex;
    return monthDistance > 1 || (monthDistance === 1 && now.getDate() > 15);
  }

  const payrollRecordRows = activeEmployees.map((employee) => payrollRowForEmployee(employee, selectedPayrollMonth));
  const manualPayrollsInMonth = payrolls.filter(
    (item) => item.month === selectedPayrollMonth && !activeEmployees.some((emp) => emp.id === item.employeeId),
  ).map((item) => ({ ...item, generated: true }));
  const allMonthPayrollRows = [...payrollRecordRows, ...manualPayrollsInMonth];

  const visiblePayrolls = allMonthPayrollRows.filter((item) => {
    const displayStatus = payrollDisplayStatus(item);
    if (payrollStatusFilter !== "all" && displayStatus !== payrollStatusFilter) return false;
    const queryText = [
      item.staffName,
      item.employeeNo,
      item.bankName,
      item.month,
      item.generated ? "generated" : "not generated",
      payrollStatusLabels[displayStatus] || displayStatus,
      item.notes,
      money.format(payrollNet(item)),
      formatDate(item.paidAt),
    ].join(" ").toLowerCase();
    return !search.trim() || queryText.includes(search.trim().toLowerCase());
  });

  const totalGross = visiblePayrolls.reduce((sum, item) => sum + Number(item.basicSalary || 0) + Number(item.allowances || 0), 0);
  const totalDeductions = visiblePayrolls.reduce((sum, item) => sum + Number(item.deductions || 0), 0);
  const totalNet = visiblePayrolls.reduce((sum, item) => sum + payrollNet(item), 0);
  const paidNet = visiblePayrolls.filter((item) => payrollDisplayStatus(item) === "paid").reduce((sum, item) => sum + payrollNet(item), 0);
  const pendingGeneratedInMonth = allMonthPayrollRows.filter((item) => item.generated && payrollDisplayStatus(item) === "pending");
  const ungeneratedCountInMonth = payrollRecordRows.filter((item) => !item.generated).length;

  const totalMandatoryContributions = activeEmployees.reduce((employeeSum, employee) => (
    employeeSum + mandatoryContributionItems.reduce((sum, item) => sum + contributionAmountForEmployee(item, employee), 0)
  ), 0);

  const bankDisbursements = Object.values(
    allMonthPayrollRows
      .filter((item) => item.generated)
      .reduce((acc, item) => {
        const emp = employees.find((e) => e.id === item.employeeId);
        const bank = (item.bankName || emp?.bankName || "UNASSIGNED").toUpperCase();
        if (!acc[bank]) acc[bank] = { bank, count: 0, net: 0, paidNet: 0 };
        acc[bank].count += 1;
        const net = payrollNet(item);
        acc[bank].net += net;
        if (payrollDisplayStatus(item) === "paid") acc[bank].paidNet += net;
        return acc;
      }, {}),
  ).sort((a, b) => b.net - a.net);

  function availableContributionsForEmployee(employee) {
    const assignedKeys = new Set(employeeAssignedContributions(employee).flatMap(contributionIdentities));
    return savedContributionItems.filter((item) => contributionIdentities(item).every((key) => !assignedKeys.has(key)));
  }

  function openEmployeeContribution(employee) {
    setFormError("");
    setEmployeeContributionTarget(employee);
    setEmployeeContributionForm(blankEmployeeContributionForm(employee.id));
  }

  function updateEmployeeContributionSource(value) {
    if (value === "manual") {
      setEmployeeContributionForm(blankEmployeeContributionForm(employeeContributionTarget?.id || ""));
      return;
    }
    const selected = savedContributionItems.find((item) => item.id === value);
    setEmployeeContributionForm({
      employeeId: employeeContributionTarget?.id || "",
      sourceContributionId: selected?.id || "manual",
      name: selected?.name || "",
      acronym: selected?.acronym || "",
      description: selected?.description || "",
      calculation: selected?.calculation || "fixed",
      calcBase: selected?.calcBase || "basic",
      rate: selected?.calculation === "percent" ? Number(selected.amount || 0) : "",
      amount: selected && employeeContributionTarget ? contributionAmountForEmployee(selected, employeeContributionTarget) : "",
    });
  }

  function employeeContributionPayload(source) {
    const employee = employees.find((item) => item.id === source.employeeId);
    return {
      employeeId: source.employeeId || "",
      employeeName: employee?.fullName || "",
      sourceContributionId: source.sourceContributionId || "manual",
      name: capitalizeEach(source.name).trim(),
      acronym: String(source.acronym || "").trim().toUpperCase(),
      description: String(source.description || "").trim(),
      calculation: source.calculation || "fixed",
      calcBase: source.calcBase || "basic",
      rate: source.calculation === "percent" ? Number(source.rate || 0) : 0,
      amount: Number(source.amount || 0),
      schoolId,
      year: Number(year),
    };
  }

  function updatePayrollDraft(setter, key, value) {
    setter((current) => {
      const next = { ...current, [key]: value };
      if (key === "employeeId") {
        const employee = employees.find((item) => item.id === value);
        if (employee) {
          const draft = payrollDraftForEmployee(employee, next.month || selectedPayrollMonth);
          next.staffName = draft.staffName;
          next.basicSalary = draft.basicSalary;
          next.allowances = draft.allowances;
          next.deductions = draft.deductions;
          next.allowanceItems = draft.allowanceItems;
          next.deductionItems = draft.deductionItems;
          next.contributionItems = draft.contributionItems;
          next.loanItems = draft.loanItems;
          next.employeeNo = draft.employeeNo;
          next.tin = draft.tin;
          next.role = draft.role;
          next.department = draft.department;
          next.bankName = draft.bankName;
          next.bankAccount = draft.bankAccount;
        }
      }
      return next;
    });
  }

  function recalculatePayrollDraftFromEmployee(setter, draft) {
    const employee = employees.find((item) => item.id === draft?.employeeId);
    if (!employee) return;
    const fresh = payrollDraftForEmployee(employee, draft.month || selectedPayrollMonth);
    setter((current) => ({
      ...current,
      staffName: fresh.staffName,
      basicSalary: fresh.basicSalary,
      allowances: fresh.allowances,
      deductions: fresh.deductions,
      allowanceItems: fresh.allowanceItems,
      deductionItems: fresh.deductionItems,
      contributionItems: fresh.contributionItems,
      loanItems: fresh.loanItems,
      employeeNo: fresh.employeeNo,
      tin: fresh.tin,
      role: fresh.role,
      department: fresh.department,
      bankName: fresh.bankName,
      bankAccount: fresh.bankAccount,
    }));
  }

  function payrollPayload(source) {
    const staffName = capitalizeEach(source.staffName).trim();
    const paidDate = source.paidDate || paidDateValue(source);
    const displayStatus = source.status || (paidDate && dateFromValue(paidDate) <= new Date(`${todayDate()}T12:00:00`) ? "paid" : "pending");
    const employee = employees.find((item) => item.id === source.employeeId);
    const reconciled = reconcilePayrollBreakdown(source);
    return {
      employeeId: source.employeeId || "",
      staffName,
      employeeNo: source.employeeNo || employee?.staffId || employee?.employeeNo || "",
      tin: source.tin || employee?.tin || "",
      role: source.role || employee?.role || "",
      department: source.department || employee?.department || "",
      bankName: source.bankName || employee?.bankName || "",
      bankAccount: source.bankAccount || employee?.bankAccount || "",
      month: source.month,
      basicSalary: Number(source.basicSalary || 0),
      allowances: Number(source.allowances || 0),
      deductions: Number(source.deductions || 0),
      allowanceItems: reconciled.allowanceItems,
      deductionItems: Array.isArray(source.deductionItems) ? source.deductionItems : [],
      contributionItems: Array.isArray(source.contributionItems) ? source.contributionItems : [],
      loanItems: Array.isArray(source.loanItems) ? source.loanItems : [],
      netPay: payrollNet(source),
      status: displayStatus,
      paidAt: paidDate ? Timestamp.fromDate(new Date(`${paidDate}T12:00:00`)) : null,
      notes: String(source.notes || "").trim(),
      schoolId,
      year: Number(year),
    };
  }

  function validatePayroll(source) {
    const payload = payrollPayload(source);
    if (!payload.staffName) return "Enter staff name.";
    if (!payload.month) return "Select month.";
    if (payload.basicSalary <= 0) return "Enter a valid basic salary.";
    if (payload.allowances < 0 || payload.deductions < 0) return "Allowances and deductions cannot be negative.";
    return "";
  }

  function nextGeneratedStaffId() {
    const existingIds = new Set(employees.map((item) => String(item.staffId || item.employeeNo || "").trim().toUpperCase()));
    let seq = employees.length + 1;
    while (existingIds.has(`EMP-${String(seq).padStart(3, "0")}`)) seq += 1;
    return `EMP-${String(seq).padStart(3, "0")}`;
  }

  function employeePayload(source, existingEmployee = null) {
    const firstName = normalizeSingleName(source.firstName);
    const secondName = normalizeSingleName(source.secondName);
    const lastName = normalizeSingleName(source.lastName);
    const fullName = [firstName, secondName, lastName].filter(Boolean).join(" ") || capitalizeEach(source.fullName).trim();
    const tinDigits = digitsOnly(source.tin, 9);
    const tin = tinDigits ? formatTin(tinDigits) : "";
    const manualStaffId = String(source.staffId || source.employeeNo || "").trim().toUpperCase();
    const existingStaffId = String(existingEmployee?.staffId || existingEmployee?.employeeNo || "").trim().toUpperCase();
    const staffId = manualStaffId || tinDigits || existingStaffId || nextGeneratedStaffId();
    const phone = formatPayrollPhone(source.phone);
    const employmentType = source.employmentType || "Permanent";
    const isFixedTerm = employmentType === "Contract" || employmentType === "Temporary";
    return {
      firstName,
      secondName,
      lastName,
      fullName,
      sex: source.sex || "",
      birthAt: source.birthDate ? Timestamp.fromDate(new Date(`${source.birthDate}T12:00:00`)) : null,
      staffId,
      employeeNo: staffId,
      role: capitalizeEach(source.role).trim(),
      department: capitalizeEach(source.department).trim(),
      hiredAt: source.hireDate ? Timestamp.fromDate(new Date(`${source.hireDate}T12:00:00`)) : null,
      employmentType,
      employmentEndAt: isFixedTerm && source.employmentEndDate ? Timestamp.fromDate(new Date(`${source.employmentEndDate}T12:00:00`)) : null,
      phone,
      bankName: String(source.bankName || "").trim().toUpperCase(),
      bankFullName: capitalizeEach(source.bankFullName).trim(),
      bankAccount: String(source.bankAccount || "").trim(),
      tin,
      basicSalary: parsePayrollMoney(source.basicSalary),
      status: source.status || "active",
      schoolId,
    };
  }

  function setupPayload(source) {
    const calculation = source.calculation || "fixed";
    return {
      name: capitalizeEach(source.name).trim(),
      itemType: source.itemType || "allowance",
      calculation,
      calcBase: calculation === "percent" && source.itemType === "deduction" ? (source.calcBase || "basic") : "basic",
      amount: Number(source.amount || 0),
      required: Boolean(source.required),
      schoolId,
      year: Number(year),
    };
  }

  function bankPayload(source) {
    const name = capitalizeEach(source.name).trim();
    const acronym = String(source.acronym || bankAcronym(source) || "").trim().toUpperCase();
    return {
      name,
      bankFullName: name,
      acronym,
      bankCode: acronym,
      shortName: acronym,
      bankShortName: acronym,
      itemType: "bank",
      calculation: "fixed",
      amount: 0,
      required: false,
      schoolId,
      year: Number(year),
    };
  }

  function contributionPayload(source) {
    const contributionKind = source.contributionKind || "mandatory";
    const acronym = String(source.acronym || "").trim().toUpperCase();
    const calculation = source.calculation || "percent";
    return {
      name: capitalizeEach(source.name).trim(),
      acronym,
      itemType: "contribution",
      contributionKind,
      calculation,
      calcBase: calculation === "percent" ? (source.calcBase || "basic") : "basic",
      amount: Number(source.amount || 0),
      required: contributionKind === "mandatory",
      schoolId,
      year: Number(year),
    };
  }

  function loanPayload(source) {
    const employee = employees.find((item) => item.id === source.employeeId);
    const principal = Number(source.principal || 0);
    const paidAmount = Math.min(Number(source.paidAmount || 0), principal);
    const status = paidAmount >= principal && principal > 0 ? "closed" : (source.status || "active");
    return {
      employeeId: source.employeeId || "",
      employeeName: employee?.fullName || source.employeeName || "",
      lender: capitalizeEach(source.lender).trim(),
      principal,
      monthlyDeduction: Number(source.monthlyDeduction || 0),
      paidAmount,
      startAt: source.startDate ? Timestamp.fromDate(new Date(`${source.startDate}T12:00:00`)) : null,
      status,
      notes: String(source.notes || "").trim(),
      schoolId,
      year: Number(year),
    };
  }

  async function importPreviousYearPayrollSetup() {
    if (!canWritePayroll || !schoolId) return;
    setBusyAction(true);
    try {
      const res = await copySchoolSetupBetweenYears({
        schoolId,
        fromYear: Number(year) - 1,
        toYear: Number(year),
        profile,
        includeFees: false,
        includePayroll: true,
      });
      const total = res.copiedPayrollSettings + res.copiedPayrollContributions + res.copiedPayrollLoans;
      if (total === 0) {
        notify("success", `All payroll settings, contributions, and active loans from ${Number(year) - 1} are already in ${year}.`);
      } else {
        notify(
          "success",
          `Imported from ${Number(year) - 1}: ${res.copiedPayrollSettings} salary/bank/contribution rule(s), ${res.copiedPayrollContributions} employee contribution(s), ${res.copiedPayrollLoans} active loan(s).`,
        );
      }
    } catch (error) {
      notify("error", error?.message || "Failed to import previous year payroll setup.");
    } finally {
      setBusyAction(false);
    }
  }

  function requestRegisterPayrollNextYear() {
    if (!canWritePayroll || !schoolId || !nextYearIsAvailable) return;
    if (!setupItems.length && !employeeContributions.length && !loans.some((l) => l.status !== "closed" && loanRemainingBalance(l) > 0)) {
      notify("error", `No payroll setup or active loans in ${year} to register into ${nextAcademicYear}.`);
      return;
    }
    setConfirmState({
      title: `Register payroll setup in ${nextAcademicYear}`,
      message: `Copy salary setup, banks, contribution rules, employee contributions, and active loans from ${year} into ${nextAcademicYear}?${nextYearSettings.length ? " Existing matching rules in the target year will be preserved." : ""}`,
      onConfirm: async () => {
        const res = await copySchoolSetupBetweenYears({
          schoolId,
          fromYear: Number(year),
          toYear: nextAcademicYear,
          profile,
          includeFees: false,
          includePayroll: true,
        });
        notify(
          "success",
          `Payroll setup registered in ${nextAcademicYear}: ${res.copiedPayrollSettings} rules/banks, ${res.copiedPayrollContributions} employee contributions, ${res.copiedPayrollLoans} active loans.`,
        );
      },
    });
  }

  async function transferPayrollSetupToSchool(event) {
    event.preventDefault();
    if (!isSuperAdmin || !schoolId || !payrollTransferTargetId || payrollTransferTargetId === schoolId) {
      setFormError("Select a different destination school.");
      return;
    }
    if (!setupItems.length) {
      setFormError(`No payroll rules or banks in ${year} to transfer.`);
      return;
    }
    setBusyAction(true);
    setFormError("");
    try {
      const targetSnap = await getDocs(query(collection(db, "payrollSettings"), where("schoolId", "==", payrollTransferTargetId)));
      const targetSettings = targetSnap.docs
        .map((item) => ({ id: item.id, ...item.data() }))
        .filter((item) => Number(item.year) === Number(year));
      const existingKeys = new Set(
        targetSettings.map((item) => `${item.itemType}::${String(item.acronym || item.name || "").trim().toLowerCase()}`),
      );
      const ops = [];
      let copied = 0;
      setupItems.filter((item) => item.itemType !== "print_layout").forEach((item) => {
        const key = `${item.itemType}::${String(item.acronym || item.name || "").trim().toLowerCase()}`;
        if (existingKeys.has(key)) return;
        existingKeys.add(key);
        const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = item;
        const ref = doc(collection(db, "payrollSettings"));
        ops.push((batch) => {
          batch.set(ref, {
            ...rest,
            name: String(rest.name || ""),
            amount: Number(rest.amount || 0),
            schoolId: payrollTransferTargetId,
            year: Number(year),
            copiedFromSchoolId: schoolId,
            copiedFromId: item.id,
            createdAt: serverTimestamp(),
            createdBy: profile.uid,
          });
        });
        copied += 1;
      });
      await commitFirestoreWrites(ops);
      const targetName = schools.find((s) => s.id === payrollTransferTargetId)?.name || "destination school";
      setPayrollTransferOpen(false);
      notify("success", `Transferred ${copied} payroll setup rule(s)/bank(s) for ${year} to ${targetName}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to transfer payroll setup.");
    } finally {
      setBusyAction(false);
    }
  }

  async function savePayroll(event) {
    event.preventDefault();
    const validation = validatePayroll(form);
    if (validation) {
      setFormError(validation);
      return;
    }
    setBusyAction(true);
    try {
      const payload = payrollPayload(form);
      const docRef = await addDoc(collection(db, "payrolls"), {
        ...payload,
        createdAt: serverTimestamp(),
        createdBy: profile.uid,
      });
      recordActivity({
        action: "payroll.created",
        actor: profile,
        schoolId,
        entity: "payrolls",
        entityId: docRef.id,
        details: { staffName: payload.staffName, month: payload.month, netPay: payload.netPay, year: Number(year) },
      });
      setForm(blankPayrollForm());
      setFormError("");
      setShowManualPayrollModal(false);
      notify("success", `Payroll entry saved for ${payload.staffName} (${payload.month}).`);
    } catch (error) {
      setFormError(error?.message || "Failed to save payroll entry.");
    } finally {
      setBusyAction(false);
    }
  }

  function openGeneratePayroll(customTargetEmployees = null) {
    setFormError("");
    setGeneratePayrollDraft({
      month: selectedPayrollMonth,
      paidDate: todayDate(),
      statusMode: "auto",
      applyLoans: true,
      targetEmployeeIds: Array.isArray(customTargetEmployees) ? customTargetEmployees.map((emp) => emp.employeeId || emp.id) : null,
    });
  }

  async function generateSinglePayroll(employeeRow) {
    if (!canWritePayroll || !schoolId || employeeRow.generated) return;
    const emp = employees.find((item) => item.id === employeeRow.employeeId);
    if (!emp) return;
    const alreadyExists = payrolls.some((item) => item.employeeId === emp.id && item.month === selectedPayrollMonth);
    if (alreadyExists) {
      notify("error", `Payroll already exists for ${emp.fullName} in ${selectedPayrollMonth}.`);
      return;
    }
    setBusyAction(true);
    try {
      const draft = payrollDraftForEmployee(emp, selectedPayrollMonth);
      const payload = payrollPayload({ ...draft, paidDate: todayDate(), status: "pending" });
      const batch = writeBatch(db);
      const payrollRef = doc(collection(db, "payrolls"));
      batch.set(payrollRef, {
        ...payload,
        loansApplied: true,
        createdAt: serverTimestamp(),
        createdBy: profile.uid,
      });
      (draft.loanItems || []).forEach((loanItem) => {
        const loanDoc = loans.find((l) => l.id === loanItem.loanId);
        if (!loanDoc) return;
        const nextPaid = Math.min(Number(loanDoc.paidAmount || 0) + Number(loanItem.amount || 0), Number(loanDoc.principal || 0));
        batch.update(doc(db, "payrollLoans", loanDoc.id), {
          paidAmount: nextPaid,
          status: nextPaid >= Number(loanDoc.principal || 0) ? "closed" : "active",
          updatedAt: serverTimestamp(),
          updatedBy: profile.uid,
        });
      });
      await batch.commit();
      recordActivity({
        action: "payroll.created",
        actor: profile,
        schoolId,
        entity: "payrolls",
        entityId: payrollRef.id,
        details: { staffName: payload.staffName, month: payload.month, netPay: payload.netPay, year: Number(year) },
      });
      notify("success", `Generated payroll for ${payload.staffName} (${selectedPayrollMonth}).`);
    } catch (error) {
      notify("error", error?.message || "Failed to generate payroll.");
    } finally {
      setBusyAction(false);
    }
  }

  async function generatePayrollForMonth(event) {
    event.preventDefault();
    if (!schoolId || activeEmployees.length === 0) {
      setFormError("No active employees to generate payroll.");
      return;
    }
    const month = generatePayrollDraft?.month || selectedPayrollMonth;
    const paidDate = generatePayrollDraft?.paidDate || "";
    if (!paidDate) {
      setFormError("Select paid date.");
      return;
    }
    const generatedStatus = generatePayrollDraft.statusMode === "paid"
      ? "paid"
      : generatePayrollDraft.statusMode === "pending"
        ? "pending"
        : (dateFromValue(paidDate) <= new Date(`${todayDate()}T12:00:00`) ? "paid" : "pending");

    const targetIds = Array.isArray(generatePayrollDraft?.targetEmployeeIds)
      ? new Set(generatePayrollDraft.targetEmployeeIds)
      : null;

    const missingEmployees = activeEmployees.filter(
      (employee) => (!targetIds || targetIds.has(employee.id)) && !payrolls.some((item) => item.employeeId === employee.id && item.month === month),
    );
    if (missingEmployees.length === 0) {
      setFormError(`Payroll for ${month} is already generated for the selected employee(s).`);
      return;
    }

    setBusyAction(true);
    try {
      const batch = writeBatch(db);
      const loanIncrements = new Map();
      missingEmployees.forEach((employee) => {
        const draft = payrollDraftForEmployee(employee, month);
        const payload = payrollPayload({ ...draft, paidDate, status: generatedStatus });
        const payrollRef = doc(collection(db, "payrolls"));
        batch.set(payrollRef, {
          ...payload,
          loansApplied: Boolean(generatePayrollDraft.applyLoans),
          createdAt: serverTimestamp(),
          createdBy: profile.uid,
        });
        if (generatePayrollDraft.applyLoans) {
          (draft.loanItems || []).forEach((loanItem) => {
            loanIncrements.set(loanItem.loanId, (loanIncrements.get(loanItem.loanId) || 0) + Number(loanItem.amount || 0));
          });
        }
      });

      if (generatePayrollDraft.applyLoans) {
        loanIncrements.forEach((addedAmount, loanId) => {
          const loanDoc = loans.find((item) => item.id === loanId);
          if (!loanDoc) return;
          const nextPaid = Math.min(Number(loanDoc.paidAmount || 0) + addedAmount, Number(loanDoc.principal || 0));
          batch.update(doc(db, "payrollLoans", loanDoc.id), {
            paidAmount: nextPaid,
            status: nextPaid >= Number(loanDoc.principal || 0) ? "closed" : "active",
            updatedAt: serverTimestamp(),
            updatedBy: profile.uid,
          });
        });
      }

      await batch.commit();
      recordActivity({
        action: "payroll.month_generated",
        actor: profile,
        schoolId,
        entity: "payrolls",
        entityId: `${month}-${year}`,
        details: { month, paidDate, status: generatedStatus, year: Number(year), employees: missingEmployees.length },
      });
      setGeneratePayrollDraft(null);
      setSelectedPayrollKeys([]);
      setFormError("");
      notify("success", `Generated ${month} payroll for ${missingEmployees.length} employee(s).`);
    } catch (error) {
      setFormError(error?.message || "Failed to generate monthly payroll.");
    } finally {
      setBusyAction(false);
    }
  }

  async function markPayrollPaid(item) {
    if (!item?.id || !canWritePayroll) return;
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrolls", item.id), {
        status: "paid",
        paidAt: Timestamp.fromDate(new Date(`${todayDate()}T12:00:00`)),
        updatedAt: serverTimestamp(),
        updatedBy: profile.uid,
      });
      notify("success", `${item.staffName} marked as Paid.`);
    } catch (error) {
      notify("error", error?.message || "Failed to update payroll status.");
    } finally {
      setBusyAction(false);
    }
  }

  async function markPayrollsPaidBatch(itemsToMark) {
    const eligible = (itemsToMark || []).filter((item) => item?.id && item.generated && payrollDisplayStatus(item) === "pending");
    if (!canWritePayroll || eligible.length === 0) return;
    setBusyAction(true);
    try {
      const batch = writeBatch(db);
      eligible.forEach((item) => {
        batch.update(doc(db, "payrolls", item.id), {
          status: "paid",
          paidAt: Timestamp.fromDate(new Date(`${todayDate()}T12:00:00`)),
          updatedAt: serverTimestamp(),
          updatedBy: profile.uid,
        });
      });
      await batch.commit();
      setSelectedPayrollKeys([]);
      notify("success", `Marked ${eligible.length} pending ${selectedPayrollMonth} record(s) as Paid.`);
    } catch (error) {
      notify("error", error?.message || "Failed to mark pending payrolls as paid.");
    } finally {
      setBusyAction(false);
    }
  }

  async function markAllPendingPaid() {
    await markPayrollsPaidBatch(pendingGeneratedInMonth);
  }

  function openPayrollEdit(item) {
    if (!item.generated) return;
    setFormError("");
    setEditingPayroll({
      ...item,
      basicSalary: Number(item.basicSalary || 0),
      allowances: Number(item.allowances || 0),
      deductions: Number(item.deductions || 0),
      status: payrollDisplayStatus(item),
      paidDate: paidDateValue(item) || todayDate(),
    });
  }

  async function savePayrollEdit(event) {
    event.preventDefault();
    const validation = validatePayroll(editingPayroll);
    if (validation) {
      setFormError(validation);
      return;
    }
    setBusyAction(true);
    try {
      const payload = payrollPayload(editingPayroll);
      await updateDoc(doc(db, "payrolls", editingPayroll.id), {
        ...payload,
        updatedAt: serverTimestamp(),
        updatedBy: profile.uid,
      });
      recordActivity({
        action: "payroll.updated",
        actor: profile,
        schoolId,
        entity: "payrolls",
        entityId: editingPayroll.id,
        details: { staffName: payload.staffName, month: payload.month, netPay: payload.netPay, year: Number(year) },
      });
      setEditingPayroll(null);
      setFormError("");
      notify("success", `Updated payroll for ${payload.staffName}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to update payroll.");
    } finally {
      setBusyAction(false);
    }
  }

  function requestDeletePayroll(item) {
    const loanReversals = item.loansApplied && Array.isArray(item.loanItems) ? item.loanItems.filter((l) => l?.loanId && Number(l.amount || 0) > 0) : [];
    setConfirmState({
      title: "Delete payroll record",
      message: loanReversals.length > 0
        ? `Delete payroll record for ${item.staffName || "this staff"} (${item.month || "-"}) and reverse ${loanReversals.length} deducted loan installment(s) back to the loan balance?`
        : `Delete payroll record for ${item.staffName || "this staff"} (${item.month || "-"})?`,
      onConfirm: async () => {
        const batch = writeBatch(db);
        batch.delete(doc(db, "payrolls", item.id));
        if (loanReversals.length > 0) {
          const reversalByLoan = new Map();
          loanReversals.forEach((l) => {
            reversalByLoan.set(l.loanId, (reversalByLoan.get(l.loanId) || 0) + Number(l.amount || 0));
          });
          reversalByLoan.forEach((amountToReverse, loanId) => {
            const loanDoc = allSchoolLoans.find((l) => l.id === loanId);
            if (!loanDoc) return;
            const nextPaid = Math.max(Number(loanDoc.paidAmount || 0) - amountToReverse, 0);
            batch.update(doc(db, "payrollLoans", loanDoc.id), {
              paidAmount: nextPaid,
              status: nextPaid >= Number(loanDoc.principal || 0) && Number(loanDoc.principal || 0) > 0 ? "closed" : "active",
              updatedAt: serverTimestamp(),
              updatedBy: profile.uid,
            });
          });
        }
        await batch.commit();
        recordActivity({
          action: "payroll.deleted",
          actor: profile,
          schoolId,
          entity: "payrolls",
          entityId: item.id,
          details: { staffName: item.staffName || "", month: item.month || "", netPay: payrollNet(item), year: Number(year), loansReversed: loanReversals.length },
        });
        notify("success", `Deleted payroll record for ${item.staffName}.`);
      },
    });
  }

  function openEditEmployeeModal(item) {
    setFormError("");
    setEditingEmployee({
      ...blankEmployeeForm(),
      ...item,
      staffId: item.staffId || item.employeeNo || "",
      employmentType: item.employmentType || "Permanent",
      birthDate: item.birthDate || dateInputValue(item.birthAt) || "",
      hireDate: item.hireDate || dateInputValue(item.hiredAt) || "",
      employmentEndDate: item.employmentEndDate || dateInputValue(item.employmentEndAt) || "",
      basicSalary: item.basicSalary !== undefined && item.basicSalary !== "" ? formatPayrollMoneyFinal(item.basicSalary) : "",
    });
  }

  function validateEmployeeDraft(draft, existingId = "") {
    if (hasWhitespace(draft.firstName) || hasWhitespace(draft.secondName) || hasWhitespace(draft.lastName)) {
      return { error: "First name, middle name, and last name should be single words (no spaces)." };
    }
    const existingEmployee = existingId ? employees.find((item) => item.id === existingId) : null;
    const payload = employeePayload(draft, existingEmployee);
    if (!payload.firstName || !payload.lastName || !payload.sex || !payload.birthAt || !payload.hiredAt || !payload.employmentType || !payload.phone) {
      return { error: "Enter first name, last name, sex, date of birth, hire date, employment type, and phone number." };
    }
    const isFixedTerm = payload.employmentType === "Contract" || payload.employmentType === "Temporary";
    if (isFixedTerm && !payload.employmentEndAt) {
      return { error: `Enter employment end date for ${payload.employmentType} employees.` };
    }
    const tinDigits = digitsOnly(draft.tin, 9);
    if (tinDigits && tinDigits.length !== 9) {
      return { error: "TIN must have exactly 9 digits if provided." };
    }
    const phoneDigits = digitsOnly(payload.phone, 12);
    if (phoneDigits.length < 9 || phoneDigits.length > 12) {
      return { error: "Enter a valid phone number (9 to 12 digits)." };
    }
    if (payload.basicSalary <= 0) {
      return { error: "Enter a valid basic salary." };
    }
    if (!payload.bankName || !payload.bankAccount) {
      return { error: "Select bank name and enter bank account #." };
    }
    const duplicateEmployee = employees.find((employee) => {
      if (existingId && employee.id === existingId) return false;
      const empTin = digitsOnly(employee.tin, 9);
      const empStaffId = String(employee.staffId || employee.employeeNo || "").trim().toUpperCase();
      return (tinDigits && empTin === tinDigits) || (payload.staffId && empStaffId === payload.staffId);
    });
    if (duplicateEmployee) {
      return { error: `TIN or Staff ID already belongs to ${duplicateEmployee.fullName || "another employee"}.` };
    }
    return { payload, error: "" };
  }

  async function saveEmployee(event) {
    event.preventDefault();
    const { payload, error } = validateEmployeeDraft(employeeForm);
    if (error) {
      setFormError(error);
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollEmployees"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.employee_created", actor: profile, schoolId, entity: "payrollEmployees", entityId: docRef.id, details: { fullName: payload.fullName, staffId: payload.staffId } });
      setEmployeeForm(blankEmployeeForm());
      setFormError("");
      setShowEmployeeForm(false);
      notify("success", `Employee ${payload.fullName} (${payload.staffId}) added.`);
    } catch (err) {
      setFormError(err?.message || "Failed to save employee.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveEmployeeEdit(event) {
    event.preventDefault();
    const { payload, error } = validateEmployeeDraft(editingEmployee, editingEmployee.id);
    if (error) {
      setFormError(error);
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollEmployees", editingEmployee.id), { ...payload, updatedAt: serverTimestamp(), updatedBy: profile.uid });
      setEditingEmployee(null);
      setFormError("");
      notify("success", `Employee ${payload.fullName} updated.`);
    } catch (err) {
      setFormError(err?.message || "Failed to update employee.");
    } finally {
      setBusyAction(false);
    }
  }

  async function toggleEmployeeStatus(employee) {
    if (!canWritePayroll) return;
    const nextStatus = employee.status === "inactive" ? "active" : "inactive";
    try {
      await updateDoc(doc(db, "payrollEmployees", employee.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
        updatedBy: profile.uid,
      });
      notify("success", `${employee.fullName} is now ${nextStatus === "active" ? "Active" : "Inactive"}.`);
    } catch (error) {
      notify("error", error?.message || "Failed to change employee status.");
    }
  }

  async function saveSetup(event) {
    event.preventDefault();
    const payload = setupPayload(setupForm);
    if (!payload.name || payload.amount < 0) {
      setFormError("Enter setup name and valid amount.");
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollSettings"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.setup_created", actor: profile, schoolId, entity: "payrollSettings", entityId: docRef.id, details: { name: payload.name, itemType: payload.itemType } });
      setSetupForm(blankSetupForm());
      setFormError("");
      notify("success", `Saved salary setup "${payload.name}".`);
    } catch (error) {
      setFormError(error?.message || "Failed to save salary setup.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveSetupEdit(event) {
    event.preventDefault();
    const payload = setupPayload(editingSetup);
    if (!payload.name || payload.amount < 0) {
      setFormError("Enter setup name and valid amount.");
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollSettings", editingSetup.id), { ...payload, updatedAt: serverTimestamp(), updatedBy: profile.uid });
      setEditingSetup(null);
      setFormError("");
      notify("success", `Updated "${payload.name}".`);
    } catch (error) {
      setFormError(error?.message || "Failed to update salary setup.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveBank(event) {
    event.preventDefault();
    const payload = bankPayload(bankForm);
    if (!payload.name || !payload.acronym) {
      setFormError("Enter full bank name and acronym.");
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollSettings"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.bank_created", actor: profile, schoolId, entity: "payrollSettings", entityId: docRef.id, details: { name: payload.name, acronym: payload.acronym } });
      setBankForm(blankBankForm());
      setFormError("");
      notify("success", `Added bank ${payload.acronym}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to add bank.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveBankEdit(event) {
    event.preventDefault();
    const payload = bankPayload(editingBank);
    if (!payload.name || !payload.acronym) {
      setFormError("Enter full bank name and acronym.");
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollSettings", editingBank.id), { ...payload, updatedAt: serverTimestamp(), updatedBy: profile.uid });
      setEditingBank(null);
      setFormError("");
      notify("success", `Updated bank ${payload.acronym}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to update bank.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveContribution(event) {
    event.preventDefault();
    const payload = contributionPayload(contributionForm);
    if (!payload.name || !payload.acronym || payload.amount <= 0) {
      setFormError("Enter contribution name, acronym, and valid value.");
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollSettings"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.contribution_created", actor: profile, schoolId, entity: "payrollSettings", entityId: docRef.id, details: { name: payload.name, acronym: payload.acronym, type: payload.contributionKind } });
      setContributionForm(blankContributionForm());
      setFormError("");
      setShowContributionForm(false);
      setShowSavedContributions(true);
      notify("success", `Saved contribution "${payload.acronym}".`);
    } catch (error) {
      setFormError(error?.message || "Failed to save contribution rule.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveContributionEdit(event) {
    event.preventDefault();
    const payload = contributionPayload(editingContribution);
    if (!payload.name || !payload.acronym || payload.amount <= 0) {
      setFormError("Enter contribution name, acronym, and valid value.");
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollSettings", editingContribution.id), { ...payload, updatedAt: serverTimestamp(), updatedBy: profile.uid });
      setEditingContribution(null);
      setFormError("");
      notify("success", `Updated contribution "${payload.acronym}".`);
    } catch (error) {
      setFormError(error?.message || "Failed to update contribution.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveEmployeeContribution(event) {
    event.preventDefault();
    const payload = employeeContributionPayload(employeeContributionForm);
    if (!payload.employeeId || !payload.name || !payload.acronym || payload.amount <= 0) {
      setFormError("Enter contribution name, acronym, and valid amount.");
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollContributions"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.employee_contribution_created", actor: profile, schoolId, entity: "payrollContributions", entityId: docRef.id, details: { employeeName: payload.employeeName, name: payload.name, amount: payload.amount } });
      setEmployeeContributionForm(blankEmployeeContributionForm());
      setEmployeeContributionTarget(null);
      setFormError("");
      notify("success", `Assigned ${payload.acronym} to ${payload.employeeName}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to save employee contribution.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveDirectContributionEdit(event) {
    event.preventDefault();
    if (!editingDirectContrib) return;
    const amount = Number(editingDirectContrib.amount || 0);
    if (!editingDirectContrib.name?.trim() || !editingDirectContrib.acronym?.trim() || amount <= 0) {
      setFormError("Enter valid name, acronym, and amount.");
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollContributions", editingDirectContrib.id), {
        name: capitalizeEach(editingDirectContrib.name).trim(),
        acronym: String(editingDirectContrib.acronym).trim().toUpperCase(),
        description: String(editingDirectContrib.description || "").trim(),
        calculation: "fixed",
        rate: 0,
        amount,
        updatedAt: serverTimestamp(),
        updatedBy: profile.uid,
      });
      setEditingDirectContrib(null);
      setFormError("");
      notify("success", "Employee contribution updated.");
    } catch (error) {
      setFormError(error?.message || "Failed to update employee contribution.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveLoan(event) {
    event.preventDefault();
    const payload = loanPayload(loanForm);
    if (!payload.employeeId || !payload.lender || payload.principal <= 0) {
      setFormError("Select employee, lender, and valid loan amount.");
      return;
    }
    setBusyAction(true);
    try {
      const docRef = await addDoc(collection(db, "payrollLoans"), { ...payload, createdAt: serverTimestamp(), createdBy: profile.uid });
      recordActivity({ action: "payroll.loan_created", actor: profile, schoolId, entity: "payrollLoans", entityId: docRef.id, details: { employeeName: payload.employeeName, lender: payload.lender, principal: payload.principal } });
      setLoanForm(blankLoanForm());
      setFormError("");
      notify("success", `Loan registered for ${payload.employeeName}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to register loan.");
    } finally {
      setBusyAction(false);
    }
  }

  async function saveLoanEdit(event) {
    event.preventDefault();
    const payload = loanPayload(editingLoan);
    if (!payload.employeeId || !payload.lender || payload.principal <= 0) {
      setFormError("Select employee, lender, and valid loan amount.");
      return;
    }
    setBusyAction(true);
    try {
      await updateDoc(doc(db, "payrollLoans", editingLoan.id), { ...payload, updatedAt: serverTimestamp(), updatedBy: profile.uid });
      setEditingLoan(null);
      setFormError("");
      notify("success", `Loan updated for ${payload.employeeName}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to update loan.");
    } finally {
      setBusyAction(false);
    }
  }

  async function recordLoanPayment(event) {
    event.preventDefault();
    if (!loanPaymentTarget) return;
    const payAmt = Number(loanPaymentAmount || 0);
    const remaining = loanRemainingBalance(loanPaymentTarget);
    if (payAmt <= 0 || payAmt > remaining) {
      setFormError(`Enter a valid repayment amount between 1 and ${money.format(remaining)}.`);
      return;
    }
    setBusyAction(true);
    try {
      const nextPaid = Math.min(Number(loanPaymentTarget.paidAmount || 0) + payAmt, Number(loanPaymentTarget.principal || 0));
      await updateDoc(doc(db, "payrollLoans", loanPaymentTarget.id), {
        paidAmount: nextPaid,
        status: nextPaid >= Number(loanPaymentTarget.principal || 0) ? "closed" : "active",
        updatedAt: serverTimestamp(),
        updatedBy: profile.uid,
      });
      setLoanPaymentTarget(null);
      setLoanPaymentAmount("");
      setFormError("");
      notify("success", `Recorded loan repayment of ${money.format(payAmt)}.`);
    } catch (error) {
      setFormError(error?.message || "Failed to record repayment.");
    } finally {
      setBusyAction(false);
    }
  }

  function requestDeletePayrollDoc(collectionName, item, label) {
    setConfirmState({
      title: "Confirm delete",
      message: `Delete "${label}"? This action cannot be undone.`,
      onConfirm: async () => {
        await deleteDoc(doc(db, collectionName, item.id));
        notify("success", `Deleted "${label}".`);
      },
    });
  }

  function payrollFormFields(draft, setter) {
    const gross = payrollGross(draft);
    const rawNet = payrollRawNet(draft);
    const net = payrollNet(draft);
    return (
      <>
        <label>Employee
          <select value={draft.employeeId || ""} onChange={(event) => updatePayrollDraft(setter, "employeeId", event.target.value)}>
            <option value="">Manual entry</option>
            {activeEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName} ({employee.staffId || employee.employeeNo || "-"})</option>)}
          </select>
        </label>
        <label>Staff name<input required value={draft.staffName || ""} onChange={(event) => updatePayrollDraft(setter, "staffName", event.target.value)} /></label>
        <label>Month<select required value={draft.month || ""} onChange={(event) => updatePayrollDraft(setter, "month", event.target.value)}><option value="">Select month</option>{monthOptions.map((month) => <option key={month} value={month}>{month}</option>)}</select></label>
        <label>Status<select value={draft.status || "pending"} onChange={(event) => updatePayrollDraft(setter, "status", event.target.value)}><option value="pending">Pending</option><option value="paid">Paid</option></select></label>
        <label>Basic salary<input required type="number" min="1" value={draft.basicSalary ?? ""} onChange={(event) => updatePayrollDraft(setter, "basicSalary", event.target.value)} /></label>
        <label>Allowances<input type="number" min="0" value={draft.allowances ?? ""} onChange={(event) => updatePayrollDraft(setter, "allowances", event.target.value)} /></label>
        <label>Deductions<input type="number" min="0" value={draft.deductions ?? ""} onChange={(event) => updatePayrollDraft(setter, "deductions", event.target.value)} /></label>
        <label>Paid date<input type="date" value={draft.paidDate || todayDate()} onChange={(event) => updatePayrollDraft(setter, "paidDate", event.target.value)} /></label>
        {draft.employeeId && (
          <div className="full-span">
            <button type="button" className="action-button secondary-button compact-button" onClick={() => recalculatePayrollDraftFromEmployee(setter, draft)}>
              <Sparkles size={14} /> Recalculate from setup, contributions & loans
            </button>
          </div>
        )}
        <label className="full-span">Notes<textarea value={draft.notes || ""} onChange={(event) => updatePayrollDraft(setter, "notes", event.target.value)} /></label>
        {rawNet < 0 && (
          <p className="error full-span">Warning: Total deductions ({money.format(draft.deductions || 0)}) exceed gross pay ({money.format(gross)}).</p>
        )}
        <div className="payroll-live-net full-span">
          <div>
            <span>Gross: {money.format(gross)} · Ded: {money.format(draft.deductions || 0)}</span>
            <strong>Net pay: {money.format(net)}</strong>
          </div>
        </div>
      </>
    );
  }

  function employeeFormFields(draft, setter) {
    const isFixedTerm = draft.employmentType === "Contract" || draft.employmentType === "Temporary";
    const previewDraft = parsePayrollMoney(draft.basicSalary) > 0
      ? payrollDraftForEmployee({ ...draft, basicSalary: parsePayrollMoney(draft.basicSalary), id: draft.id || "__preview__" }, selectedPayrollMonth)
      : null;

    return (
      <>
        <label>First name *<input required value={draft.firstName || ""} onChange={(event) => setter({ ...draft, firstName: normalizeSingleName(event.target.value) })} /></label>
        <label>Middle name (Optional)<input value={draft.secondName || ""} onChange={(event) => setter({ ...draft, secondName: normalizeSingleName(event.target.value) })} /></label>
        <label>Last name *<input required value={draft.lastName || ""} onChange={(event) => setter({ ...draft, lastName: normalizeSingleName(event.target.value) })} /></label>
        <label>Sex *<select required value={draft.sex || ""} onChange={(event) => setter({ ...draft, sex: event.target.value })}><option value="">Select sex</option><option value="Male">Male</option><option value="Female">Female</option></select></label>
        <label>Date of birth *<input required type="date" value={draft.birthDate || dateInputValue(draft.birthAt) || ""} onChange={(event) => setter({ ...draft, birthDate: event.target.value })} /></label>
        <label>Hire date *<input required type="date" value={draft.hireDate || dateInputValue(draft.hiredAt) || ""} onChange={(event) => setter({ ...draft, hireDate: event.target.value })} /></label>
        <label>Employment type *
          <select required value={draft.employmentType || "Permanent"} onChange={(event) => setter({ ...draft, employmentType: event.target.value })}>
            <option value="Permanent">Permanent</option>
            <option value="Contract">Contract</option>
            <option value="Temporary">Temporary</option>
          </select>
        </label>
        <label>
          {isFixedTerm ? "Contract end date *" : "End date (Permanent = N/A)"}
          <input
            required={isFixedTerm}
            disabled={!isFixedTerm}
            type="date"
            value={isFixedTerm ? (draft.employmentEndDate || dateInputValue(draft.employmentEndAt) || "") : ""}
            onChange={(event) => setter({ ...draft, employmentEndDate: event.target.value })}
          />
        </label>
        <label>Role / Position<input placeholder="e.g. Teacher, Bursar" value={draft.role || ""} onChange={(event) => setter({ ...draft, role: event.target.value })} /></label>
        <label>Department<input placeholder="e.g. Academics, Finance" value={draft.department || ""} onChange={(event) => setter({ ...draft, department: event.target.value })} /></label>
        <label>Phone # *<input required inputMode="numeric" placeholder="0712-345-678" value={draft.phone || ""} onChange={(event) => setter({ ...draft, phone: formatPayrollPhone(event.target.value) })} /></label>
        <label>Staff ID (Auto if blank)<input placeholder="e.g. EMP-001 or TIN" value={draft.staffId || draft.employeeNo || ""} onChange={(event) => {
          const val = event.target.value.toUpperCase();
          setter({ ...draft, staffId: val, employeeNo: val });
        }} /></label>
        <label>TIN (Optional)<input inputMode="numeric" placeholder="123-456-789" value={draft.tin || ""} onChange={(event) => {
          const tin = formatTin(event.target.value);
          setter({ ...draft, tin });
        }} /></label>
        <div className="payroll-form-section full-span">
          <span>Salary & Bank Details</span>
        </div>
        <label>Basic salary *
          <input
            required
            inputMode="decimal"
            value={draft.basicSalary || ""}
            onBlur={(event) => setter({ ...draft, basicSalary: formatPayrollMoneyFinal(event.target.value) })}
            onChange={(event) => setter({ ...draft, basicSalary: formatPayrollMoneyInput(event.target.value) })}
          />
        </label>
        <label>Bank name *
          <select required value={String(draft.bankName || "").trim().toUpperCase()} onChange={(event) => {
            const selectedBank = payrollBanks.find((bank) => bankAcronym(bank) === event.target.value);
            setter({
              ...draft,
              bankName: event.target.value,
              bankFullName: selectedBank?.bankFullName || selectedBank?.name || "",
              bankAccount: draft.bankName === event.target.value ? (draft.bankAccount || "") : "",
            });
          }}>
            <option value="">{payrollBanks.length ? "Select bank" : "No banks configured yet"}</option>
            {payrollBanks.map((bank) => {
              const acronym = bankAcronym(bank);
              return <option key={bank.id} value={acronym}>{acronym}{bank.name && bank.name !== acronym ? ` — ${bank.name}` : ""}</option>;
            })}
          </select>
        </label>
        {payrollBanks.length === 0 && (
          <div className="full-span payroll-inline-hint">
            <span>No banks found for {year}. Add banks under the <strong>Banks</strong> tab first.</span>
          </div>
        )}
        {draft.bankName && <label className="full-span">Bank Account # *<input required value={draft.bankAccount || ""} onChange={(event) => setter({ ...draft, bankAccount: event.target.value })} /></label>}
        {previewDraft && (
          <div className="payroll-live-net full-span">
            <div>
              <span>Est. Gross: {money.format(payrollGross(previewDraft))} · Auto Ded & Contrib: {money.format(previewDraft.deductions)}</span>
              <strong>Est. Monthly Net: {money.format(payrollNet(previewDraft))}</strong>
            </div>
          </div>
        )}
      </>
    );
  }

  function setupFormFields(draft, setter) {
    const isPercentDeduction = draft.calculation === "percent" && draft.itemType === "deduction";
    return (
      <>
        <label>Type<select value={draft.itemType || "allowance"} onChange={(event) => setter({ ...draft, itemType: event.target.value })}>{Object.entries(salarySetupTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Name<input required value={draft.name || ""} onChange={(event) => setter({ ...draft, name: event.target.value })} /></label>
        <label>Calculation<select value={draft.calculation || "fixed"} onChange={(event) => setter({ ...draft, calculation: event.target.value })}><option value="fixed">Fixed amount</option><option value="percent">Percent (%)</option></select></label>
        {isPercentDeduction && (
          <label>Percent base
            <select value={draft.calcBase || "basic"} onChange={(event) => setter({ ...draft, calcBase: event.target.value })}>
              <option value="basic">Basic Salary</option>
              <option value="gross">Gross Pay (Basic + Allowances)</option>
            </select>
          </label>
        )}
        <label>{draft.calculation === "percent" ? "Percent (%)" : "Amount (TZS)"}<input required type="number" min="0" step={draft.calculation === "percent" ? "0.01" : "1"} value={draft.amount ?? ""} onChange={(event) => setter({ ...draft, amount: event.target.value })} /></label>
        <label className="checkbox-row full-span"><input type="checkbox" checked={Boolean(draft.required)} onChange={(event) => setter({ ...draft, required: event.target.checked })} /> Apply automatically to new payroll</label>
      </>
    );
  }

  function bankFormFields(draft, setter) {
    return (
      <>
        <label>Full bank name<input required value={draft.name || ""} onChange={(event) => setter({ ...draft, name: event.target.value })} /></label>
        <label>Acronym<input required value={draft.acronym || draft.bankCode || draft.shortName || draft.bankShortName || ""} onChange={(event) => {
          const acronym = event.target.value.toUpperCase();
          setter({ ...draft, acronym, bankCode: acronym, shortName: acronym, bankShortName: acronym });
        }} /></label>
      </>
    );
  }

  function contributionFormFields(draft, setter) {
    return (
      <>
        <label>Contribution name<input required value={draft.name || ""} onChange={(event) => setter({ ...draft, name: event.target.value })} /></label>
        <label>Acronym<input required value={draft.acronym || ""} onChange={(event) => setter({ ...draft, acronym: event.target.value.toUpperCase() })} /></label>
        <label>Contribution type
          <select value={draft.contributionKind || "mandatory"} onChange={(event) => setter({ ...draft, contributionKind: event.target.value })}>
            <option value="mandatory">Mandatory</option>
            <option value="optional">Optional</option>
          </select>
        </label>
        <label>Calculate by
          <select value={draft.calculation || "percent"} onChange={(event) => setter({ ...draft, calculation: event.target.value })}>
            <option value="percent">%</option>
            <option value="fixed">Fixed amount</option>
          </select>
        </label>
        {draft.calculation === "percent" && (
          <label>Percent base
            <select value={draft.calcBase || "basic"} onChange={(event) => setter({ ...draft, calcBase: event.target.value })}>
              <option value="basic">Basic Salary</option>
              <option value="gross">Gross Pay (Basic + Allowances)</option>
            </select>
          </label>
        )}
        <label>{draft.calculation === "percent" ? `Percent of ${draft.calcBase === "gross" ? "gross pay" : "basic salary"}` : "Amount (TZS)"}
          <input required type="number" min="0" step={draft.calculation === "percent" ? "0.01" : "1"} value={draft.amount ?? ""} onChange={(event) => setter({ ...draft, amount: event.target.value })} />
        </label>
      </>
    );
  }

  function loanFormFields(draft, setter) {
    return (
      <>
        <label>Employee<select required value={draft.employeeId || ""} onChange={(event) => setter({ ...draft, employeeId: event.target.value })}><option value="">Select employee</option>{activeEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName}</option>)}</select></label>
        <label>Lender<input required value={draft.lender || ""} onChange={(event) => setter({ ...draft, lender: event.target.value })} /></label>
        <label>Principal<input required type="number" min="1" value={draft.principal ?? ""} onChange={(event) => setter({ ...draft, principal: event.target.value })} /></label>
        <label>Monthly deduction<input type="number" min="0" value={draft.monthlyDeduction ?? ""} onChange={(event) => setter({ ...draft, monthlyDeduction: event.target.value })} /></label>
        <label>Paid amount<input type="number" min="0" value={draft.paidAmount ?? ""} onChange={(event) => setter({ ...draft, paidAmount: event.target.value })} /></label>
        <label>Start date<input type="date" value={draft.startDate || dateInputValue(draft.startAt) || todayDate()} onChange={(event) => setter({ ...draft, startDate: event.target.value })} /></label>
        <label>Status<select value={draft.status || "active"} onChange={(event) => setter({ ...draft, status: event.target.value })}><option value="active">Active</option><option value="closed">Closed</option></select></label>
        <label className="full-span">Notes<textarea value={draft.notes || ""} onChange={(event) => setter({ ...draft, notes: event.target.value })} /></label>
      </>
    );
  }

  function slipDetails(slip) {
    if (!slip) return null;
    const employee = employees.find((item) => item.id === slip.employeeId) || {};
    const displayStatus = slip.generated === false ? "not_generated" : payrollDisplayStatus({ ...slip, generated: true });
    const reconciled = reconcilePayrollBreakdown(slip);
    const gross = payrollGross(slip);
    const rawNet = payrollRawNet(slip);
    return {
      slip,
      employee,
      displayStatus,
      staffName: slip.staffName || employee.fullName || "-",
      staffId: slip.employeeNo || employee.staffId || employee.employeeNo || "-",
      tin: slip.tin || employee.tin || "-",
      role: slip.role || employee.role || "-",
      department: slip.department || employee.department || "-",
      bank: [slip.bankName || employee.bankName, slip.bankAccount || employee.bankAccount].filter(Boolean).join(" - ") || "-",
      allowanceItems: reconciled.allowanceItems,
      deductionItems: reconciled.deductionItems,
      gross,
      rawNet,
      net: payrollNet(slip),
    };
  }

  function openPrintIframe(html, errorMessage = "Unable to initialize print view.") {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);
    const frameDoc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!frameDoc) {
      iframe.remove();
      notify("error", errorMessage);
      return;
    }
    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();
    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        window.setTimeout(() => iframe.remove(), 1500);
      }
    }, 220);
  }

  async function savePayrollPrintSetup(config) {
    if (!canWritePayroll || !schoolId) return;
    const normalized = normalizePayrollPrintSetup(config, currentSchool || {});
    const docId = `${schoolId}${PAYROLL_PRINT_SETTING_SUFFIX}`;
    await setDoc(doc(db, "payrollSettings", docId), {
      schoolId,
      year: 0,
      itemType: "print_layout",
      name: "Payroll & Salary Slip Print Setup",
      amount: 0,
      config: normalized,
      updatedAt: serverTimestamp(),
      updatedBy: profile.uid,
      ...(savedPrintSetupDoc?.createdAt ? { createdAt: savedPrintSetupDoc.createdAt } : { createdAt: serverTimestamp() }),
    });
    recordActivity({
      action: "payroll.print_setup_saved",
      actor: profile,
      schoolId,
      entity: "payrollSettings",
      entityId: docId,
      details: {
        slipTemplate: normalized.slipTemplate,
        slipLayoutMode: normalized.slipLayoutMode,
        registerOrientation: normalized.registerOrientation,
        themeColor: normalized.accentColor,
      },
    });
  }

  function printSalarySlipsList(slipsToPrint, layoutMode = slipPrintLayout) {
    const sorted = [...(slipsToPrint || [])].sort((a, b) => (
      payrollMonthIndex(a.month) - payrollMonthIndex(b.month)
      || String(a.staffName || "").localeCompare(String(b.staffName || ""))
    ));
    if (!sorted.length) {
      notify("error", "No salary slips available to print or download.");
      return;
    }
    const html = buildSalarySlipsPrintHtml({
      slips: sorted,
      employees,
      school: currentSchool || {},
      year,
      setup: printSetup,
      layoutModeOverride: layoutMode,
      previewMode: false,
      formatMoney: (val) => money.format(val || 0),
      formatDate,
      payrollStatusLabels,
      payrollDisplayStatus,
      reconcileBreakdown: reconcilePayrollBreakdown,
      payrollGross,
      payrollNet,
      payrollMonthIndex,
    });
    openPrintIframe(html, "Unable to initialize salary slips print view.");
  }

  function printFullPayrollReport(recordsToPrint, titleLabel = "") {
    const records = [...(recordsToPrint || [])].sort((a, b) => (
      payrollMonthIndex(a.month) - payrollMonthIndex(b.month)
      || String(a.staffName || "").localeCompare(String(b.staffName || ""))
    ));
    if (!records.length) {
      notify("error", "No payroll records available to print.");
      return;
    }
    const heading = titleLabel || `${printSetup.registerTitle || "MONTHLY PAYROLL REGISTER"} · ${selectedPayrollMonth} ${year}`;
    const html = buildFullPayrollPrintHtml({
      records,
      employees,
      school: currentSchool || {},
      year,
      titleLabel: heading,
      setup: printSetup,
      previewMode: false,
      formatMoney: (val) => money.format(val || 0),
      formatDate,
      payrollStatusLabels,
      payrollDisplayStatus,
      payrollNet,
      payrollMonthIndex,
    });
    openPrintIframe(html, "Unable to initialize full payroll print view.");
  }

  async function downloadPayrollWorkbook(mode = "summary") {
    const xlsxMod = await import("xlsx-js-style");
    const XLSX = xlsxMod.default || xlsxMod;
    const filteredPayrolls = (downloadMonthFilter === "all"
      ? payrolls
      : payrolls.filter((item) => item.month === downloadMonthFilter)
    ).slice().sort((a, b) => (
      payrollMonthIndex(a.month) - payrollMonthIndex(b.month)
      || String(a.staffName || "").localeCompare(String(b.staffName || ""))
    ));
    const monthSuffix = downloadMonthFilter === "all" ? "all-months" : downloadMonthFilter.toLowerCase();

    if (mode === "employees") {
      const rows = [
        ["Staff ID", "Full Name", "Role", "Department", "Employment Type", "Sex", "Phone #", "TIN", "Basic Salary", "Bank", "Account #", "Status"],
        ...employees.map((item) => [
          item.staffId || item.employeeNo || item.tin || "",
          item.fullName || [item.firstName, item.secondName, item.lastName].filter(Boolean).join(" "),
          item.role || "",
          item.department || "",
          item.employmentType || "",
          item.sex || "",
          item.phone || "",
          item.tin || "",
          Number(item.basicSalary || 0),
          item.bankName || "",
          item.bankAccount || "",
          item.status === "inactive" ? "Inactive" : "Active",
        ]),
      ];
      const ws = XLSX.utils.aoa_to_sheet(safeExcelRows(rows));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Employees");
      XLSX.writeFile(wb, `payroll-employees-${year}.xlsx`, { bookType: "xlsx" });
      return;
    }

    if (mode === "bank_schedule") {
      const rows = [
        ["Month", "Employee Name", "Staff ID", "Bank Acronym", "Bank Account #", "Net Pay (TZS)", "Status", "Paid Date"],
        ...filteredPayrolls.map((item) => {
          const emp = employees.find((e) => e.id === item.employeeId);
          return [
            item.month || "",
            item.staffName || emp?.fullName || "",
            item.employeeNo || emp?.staffId || "",
            item.bankName || emp?.bankName || "",
            item.bankAccount || emp?.bankAccount || "",
            payrollNet(item),
            payrollStatusLabels[payrollDisplayStatus({ ...item, generated: true })] || item.status || "",
            formatDate(item.paidAt),
          ];
        }),
      ];
      const totalBankNet = filteredPayrolls.reduce((sum, item) => sum + payrollNet(item), 0);
      rows.push(["", "TOTAL DISBURSEMENT", "", "", "", totalBankNet, "", ""]);
      const ws = XLSX.utils.aoa_to_sheet(safeExcelRows(rows));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Bank Transfer");
      XLSX.writeFile(wb, `payroll-bank-transfer-${monthSuffix}-${year}.xlsx`, { bookType: "xlsx" });
      return;
    }

    if (mode === "contributions") {
      const rows = [
        ["Staff ID", "Employee Name", "Basic Salary", "Contributions Breakdown", "Total Deductions"],
        ...activeEmployees.map((emp) => {
          const assigned = employeeAssignedContributions(emp);
          const total = assigned.reduce((sum, item) => sum + item.computedAmount, 0);
          return [
            emp.staffId || emp.employeeNo || "",
            emp.fullName || "",
            Number(emp.basicSalary || 0),
            assigned.map((item) => `${item.acronym || item.name}: ${item.computedAmount}`).join("; ") || "-",
            total,
          ];
        }),
      ];
      const ws = XLSX.utils.aoa_to_sheet(safeExcelRows(rows));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Contributions");
      XLSX.writeFile(wb, `payroll-contributions-${year}.xlsx`, { bookType: "xlsx" });
      return;
    }

    const sumBasic = filteredPayrolls.reduce((sum, item) => sum + Number(item.basicSalary || 0), 0);
    const sumAllow = filteredPayrolls.reduce((sum, item) => sum + Number(item.allowances || 0), 0);
    const sumGross = sumBasic + sumAllow;
    const sumDed = filteredPayrolls.reduce((sum, item) => sum + Number(item.deductions || 0), 0);
    const sumNet = filteredPayrolls.reduce((sum, item) => sum + payrollNet(item), 0);

    const rows = [
      ["Month", "Employee", "Staff ID", "Role / Dept", "Bank", "Account #", "Basic Salary", "Allowances", "Gross Pay", "Deductions", "Net Pay", "Status", "Paid Date"],
      ...filteredPayrolls.map((item) => {
        const emp = employees.find((e) => e.id === item.employeeId);
        const basic = Number(item.basicSalary || 0);
        const allow = Number(item.allowances || 0);
        return [
          item.month || "",
          item.staffName || "",
          item.employeeNo || emp?.staffId || "",
          [item.role || emp?.role, item.department || emp?.department].filter(Boolean).join(" / "),
          item.bankName || emp?.bankName || "",
          item.bankAccount || emp?.bankAccount || "",
          basic,
          allow,
          basic + allow,
          Number(item.deductions || 0),
          payrollNet(item),
          payrollStatusLabels[payrollDisplayStatus({ ...item, generated: true })] || item.status || "",
          formatDate(item.paidAt),
        ];
      }),
      ["", "TOTAL", "", "", "", "", sumBasic, sumAllow, sumGross, sumDed, sumNet, "", ""],
    ];
    const worksheet = XLSX.utils.aoa_to_sheet(safeExcelRows(rows));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Payroll");
    XLSX.writeFile(workbook, `payroll-summary-${monthSuffix}-${year}.xlsx`, { bookType: "xlsx" });
  }

  const filteredSlips = useMemo(() => (
    payrolls
      .filter((item) => slipMonthFilter === "all" || item.month === slipMonthFilter)
      .slice()
      .sort((a, b) => (
        payrollMonthIndex(a.month) - payrollMonthIndex(b.month)
        || String(a.staffName || "").localeCompare(String(b.staffName || ""))
      ))
  ), [payrolls, slipMonthFilter]);

  function selectedSlip() {
    return filteredSlips.find((item) => item.id === selectedSlipId) || filteredSlips[0] || null;
  }

  const visibleEmployees = employees.filter((item) => {
    const isInactive = item.status === "inactive";
    if (employeeStatusFilter === "active" && isInactive) return false;
    if (employeeStatusFilter === "inactive" && !isInactive) return false;
    const q = employeeSearch.trim().toLowerCase();
    if (!q) return true;
    return [
      item.staffId,
      item.employeeNo,
      item.fullName,
      item.role,
      item.department,
      item.bankName,
      item.phone,
      item.tin,
    ].join(" ").toLowerCase().includes(q);
  });

  const visibleLoans = loans.filter((item) => {
    if (loanStatusFilter === "active" && item.status === "closed") return false;
    if (loanStatusFilter === "closed" && item.status !== "closed") return false;
    const q = loanSearch.trim().toLowerCase();
    if (!q) return true;
    return [
      employeeName(employees, item.employeeId, item.employeeName || ""),
      item.lender,
      item.notes,
    ].join(" ").toLowerCase().includes(q);
  });

  const visibleContribEmployees = activeEmployees.filter((employee) => {
    const q = contribSearch.trim().toLowerCase();
    if (!q) return true;
    return [
      employee.fullName,
      employee.staffId,
      employee.department,
      employeeContributionDisplay(employee),
    ].join(" ").toLowerCase().includes(q);
  });

  function payrollRowKey(item) {
    return item.id || `draft:${item.employeeId || item.staffName}:${item.month}`;
  }

  function payrollRecordsView() {
    const sortedPayrolls = [...visiblePayrolls].sort((a, b) => String(a.staffName || "").localeCompare(String(b.staffName || "")));
    const generatedInView = sortedPayrolls.filter((item) => item.generated);
    const selectedSet = new Set(selectedPayrollKeys);
    const selectedRows = sortedPayrolls.filter((item) => selectedSet.has(payrollRowKey(item)));
    const selectedUngenerated = selectedRows.filter((item) => !item.generated);
    const selectedPending = selectedRows.filter((item) => item.generated && payrollDisplayStatus(item) === "pending");
    const selectedGenerated = selectedRows.filter((item) => item.generated);
    const allSelected = sortedPayrolls.length > 0 && sortedPayrolls.every((item) => selectedSet.has(payrollRowKey(item)));
    const employeesMissingBank = activeEmployees.filter((emp) => !emp.bankName || !emp.bankAccount).length;

    return (
      <>
        <div className="payment-summary-strip payroll-summary-strip">
          <div><span>Gross pay</span><strong>{money.format(totalGross)}</strong></div>
          <div><span>Deductions</span><strong>{money.format(totalDeductions)}</strong></div>
          <div><span>Net payroll</span><strong>{money.format(totalNet)}</strong></div>
          <div><span>Paid net</span><strong>{money.format(paidNet)}</strong></div>
        </div>
        {(employeesMissingBank > 0 || (setupItems.length === 0 && previousYearSettings.length > 0)) && (
          <div className="payroll-banner payroll-banner-info">
            <span>
              {setupItems.length === 0 && previousYearSettings.length > 0
                ? `No salary setup or banks saved for ${year} yet (${previousYearSettings.length} found in ${Number(year) - 1}). `
                : ""}
              {employeesMissingBank > 0 ? `${employeesMissingBank} active employee(s) are missing bank details.` : ""}
            </span>
            {canWritePayroll && setupItems.length === 0 && previousYearSettings.length > 0 && (
              <button type="button" className="action-button secondary-button compact-button" onClick={importPreviousYearPayrollSetup} disabled={busyAction}>
                {busyAction ? <Loader small /> : <Sparkles size={14} />} Import {Number(year) - 1} setup
              </button>
            )}
          </div>
        )}
        <div className="grid">
          <Panel
            title={`Payroll run · ${selectedPayrollMonth} ${year}`}
            actions={(
              <div className="payroll-actions">
                {canWritePayroll && (
                  <>
                    <button
                      className="primary"
                      type="button"
                      onClick={() => openGeneratePayroll(selectedUngenerated.length > 0 ? selectedUngenerated : null)}
                      disabled={!schoolId || activeEmployees.length === 0 || (selectedUngenerated.length === 0 && ungeneratedCountInMonth === 0) || busyAction}
                    >
                      {busyAction ? <Loader small /> : <Sparkles size={17} />}{" "}
                      {selectedUngenerated.length > 0
                        ? `Generate selected (${selectedUngenerated.length})`
                        : `Generate payroll${ungeneratedCountInMonth > 0 ? ` (${ungeneratedCountInMonth})` : ""}`}
                    </button>
                    {(selectedPending.length > 0 || pendingGeneratedInMonth.length > 0) && (
                      <button
                        className="action-button secondary-button"
                        type="button"
                        onClick={() => markPayrollsPaidBatch(selectedPending.length > 0 ? selectedPending : pendingGeneratedInMonth)}
                        disabled={busyAction}
                      >
                        {busyAction ? <Loader small /> : <Check size={16} />}{" "}
                        {selectedPending.length > 0
                          ? `Mark selected paid (${selectedPending.length})`
                          : `Mark all paid (${pendingGeneratedInMonth.length})`}
                      </button>
                    )}
                    <button
                      className="action-button secondary-button"
                      type="button"
                      onClick={() => {
                        setFormError("");
                        setForm({ ...blankPayrollForm(), month: selectedPayrollMonth });
                        setShowManualPayrollModal(true);
                      }}
                      disabled={!schoolId}
                    >
                      <Plus size={16} /> Manual entry
                    </button>
                  </>
                )}
                <button
                  className="action-button secondary-button"
                  type="button"
                  onClick={() => printFullPayrollReport(
                    selectedRows.length > 0 ? selectedRows : sortedPayrolls,
                    `Payroll Register · ${selectedPayrollMonth} ${year}`,
                  )}
                  disabled={sortedPayrolls.length === 0}
                >
                  <Printer size={16} /> Print full payroll ({selectedRows.length > 0 ? selectedRows.length : sortedPayrolls.length})
                </button>
                <button
                  className="action-button secondary-button"
                  type="button"
                  onClick={() => printSalarySlipsList(selectedGenerated.length > 0 ? selectedGenerated : generatedInView)}
                  disabled={generatedInView.length === 0}
                >
                  <FileDown size={16} /> Print all slips ({selectedGenerated.length > 0 ? selectedGenerated.length : generatedInView.length})
                </button>
                {onNavigate && (
                  <button
                    className="action-button secondary-button"
                    type="button"
                    onClick={() => onNavigate("payroll_print_setup")}
                    title="Customize payroll register and salary slip PDF layout"
                  >
                    <SlidersHorizontal size={16} /> Print Setup
                  </button>
                )}
                <select value={monthFilter} onChange={(event) => setMonthFilter(event.target.value)}>
                  {monthOptions.map((month) => <option key={month} value={month}>{month}</option>)}
                </select>
                <select value={payrollStatusFilter} onChange={(event) => setPayrollStatusFilter(event.target.value)}>
                  <option value="all">All statuses</option>
                  <option value="paid">Paid</option>
                  <option value="pending">Pending</option>
                  <option value="not_generated">Not generated</option>
                </select>
                <div className="search panel-search">
                  <Search size={16} />
                  <input placeholder="Search staff, bank, status" value={search} onChange={(event) => setSearch(event.target.value)} />
                </div>
              </div>
            )}
          >
            {payrollError && <p className="error">{payrollError}</p>}
            <DataTable
              loading={payrollDataLoading}
              loadingText="Loading payroll records..."
              columns={[
                <input
                  key="sel-all"
                  type="checkbox"
                  aria-label="Select all payroll rows"
                  checked={allSelected}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedPayrollKeys(sortedPayrolls.map(payrollRowKey));
                    } else {
                      setSelectedPayrollKeys([]);
                    }
                  }}
                />,
                "Staff & Role",
                "Bank",
                "Basic",
                "Allowances",
                "Deductions",
                "Net Pay",
                "Status",
                "Paid Date",
                "Actions",
              ]}
              rows={sortedPayrolls.map((item) => {
                const key = payrollRowKey(item);
                const displayStatus = payrollDisplayStatus(item);
                const locked = isPayrollLocked(item) && !isSuperAdmin;
                const emp = employees.find((e) => e.id === item.employeeId) || {};
                const bankStr = [item.bankName || emp.bankName, item.bankAccount || emp.bankAccount].filter(Boolean).join(" · ") || "-";
                const roleStr = [item.role || emp.role, item.department || emp.department].filter(Boolean).join(" · ");
                return [
                  <input
                    key={key}
                    type="checkbox"
                    aria-label={`Select ${item.staffName || "employee"}`}
                    checked={selectedSet.has(key)}
                    onChange={(e) => {
                      setSelectedPayrollKeys((current) => (
                        e.target.checked ? [...new Set([...current, key])] : current.filter((k) => k !== key)
                      ));
                    }}
                  />,
                  <div className="payroll-staff-cell">
                    <strong>{item.staffName || "-"}</strong>
                    {roleStr && <small>{roleStr}</small>}
                  </div>,
                  bankStr,
                  money.format(Number(item.basicSalary || 0)),
                  money.format(Number(item.allowances || 0)),
                  money.format(Number(item.deductions || 0)),
                  <strong>{money.format(payrollNet(item))}</strong>,
                  item.generated
                    ? <span className={`status-pill status-${displayStatus}`}>{payrollStatusLabels[displayStatus] || displayStatus}{isPayrollLocked(item) ? " · Locked" : ""}</span>
                    : <span className="status-pill status-disabled">Not generated</span>,
                  item.generated ? formatDate(item.paidAt) : "-",
                  canWritePayroll ? (
                    item.generated ? (
                      <div className="table-actions">
                        {displayStatus === "pending" && !locked && (
                          <button className="icon-button" onClick={() => markPayrollPaid(item)} title="Mark as paid" disabled={busyAction}>
                            {busyAction ? <Loader small /> : <CheckCircle2 size={17} />}
                          </button>
                        )}
                        <button className="icon-button" onClick={() => setViewingPayroll(item)} title="View breakdown">
                          <ReceiptText size={17} />
                        </button>
                        <button className="icon-button" onClick={() => printSalarySlipsList([item])} title="Print slip">
                          <Printer size={17} />
                        </button>
                        {!locked && (
                          <>
                            <button className="icon-button" onClick={() => openPayrollEdit(item)} title="Edit payroll"><Pencil size={17} /></button>
                            <button className="icon-button danger-button" onClick={() => requestDeletePayroll(item)} title="Delete payroll"><Trash2 size={17} /></button>
                          </>
                        )}
                      </div>
                    ) : (
                      <div className="table-actions">
                        <button className="icon-button" onClick={() => setViewingPayroll(item)} title="Preview salary breakdown">
                          <ReceiptText size={17} />
                        </button>
                        <button
                          className="action-button secondary-button compact-button"
                          type="button"
                          onClick={() => generateSinglePayroll(item)}
                          disabled={busyAction}
                        >
                          {busyAction ? <Loader small /> : <Sparkles size={14} />} Generate
                        </button>
                      </div>
                    )
                  ) : (
                    <button className="icon-button" onClick={() => setViewingPayroll(item)} title="View breakdown"><ReceiptText size={17} /></button>
                  ),
                ];
              })}
            />
          </Panel>
        </div>
      </>
    );
  }

  return (
    <section className="payroll-page">
      {banner && (
        <div className={`payroll-banner ${banner.type === "error" ? "payroll-banner-error" : "payroll-banner-success"}`} role="status">
          <span>{banner.text}</span>
          <button type="button" className="icon-button" onClick={() => setBanner(null)} aria-label="Dismiss notification">
            <X size={15} />
          </button>
        </div>
      )}

      {confirmState && (
        <Modal title={confirmState.title} onClose={() => setConfirmState(null)}>
          <div className="form-stack">
            <p>{confirmState.message}</p>
            <div className="modal-actions">
              <button type="button" className="action-button secondary-button" onClick={() => setConfirmState(null)}>Cancel</button>
              <button
                type="button"
                className="action-button danger-button"
                onClick={async () => {
                  const fn = confirmState.onConfirm;
                  setConfirmState(null);
                  await fn();
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </Modal>
      )}

      {showManualPayrollModal && (
        <Modal title="Add manual payroll entry" onClose={() => { setShowManualPayrollModal(false); setFormError(""); }}>
          <form className="form-grid" onSubmit={savePayroll}>
            {formError && <p className="error full-span">{formError}</p>}
            {payrollFormFields(form, setForm)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save payroll entry</button>
          </form>
        </Modal>
      )}

      {editingPayroll && (
        <Modal title={`Edit payroll - ${editingPayroll.staffName || "-"}`} onClose={() => { setEditingPayroll(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={savePayrollEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {payrollFormFields(editingPayroll, setEditingPayroll)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save payroll</button>
          </form>
        </Modal>
      )}

      {viewingPayroll && (() => {
        const info = slipDetails(viewingPayroll);
        return (
          <Modal title={`Payroll breakdown - ${info.staffName}`} onClose={() => setViewingPayroll(null)}>
            <div className="salary-slip-preview" style={{ borderTop: `4px solid ${slipTheme.accent}` }}>
              <header>
                <div>
                  <strong>{info.staffName}</strong>
                  <span>{printSetup.slipTitle} · {viewingPayroll.month} {year} · Ref: {buildSlipReference(viewingPayroll, year)}</span>
                </div>
                <button className="action-button" type="button" onClick={() => printSalarySlipsList([viewingPayroll], "single")}>
                  <Printer size={17} /> Print / Save PDF
                </button>
              </header>
              <div className="slip-meta-grid">
                <div><span>Staff ID / TIN</span><strong>{info.staffId} · {info.tin}</strong></div>
                <div><span>Role / Dept</span><strong>{info.role} · {info.department}</strong></div>
                <div><span>Bank</span><strong>{info.bank}</strong></div>
                <div><span>Paid Date / Status</span><strong>{viewingPayroll.generated === false ? "-" : formatDate(viewingPayroll.paidAt)} · {payrollStatusLabels[info.displayStatus] || info.displayStatus}</strong></div>
              </div>
              <div className="slip-breakdown-grid">
                <table>
                  <thead><tr><th style={{ background: slipTheme.soft, color: slipTheme.dark }}>Earnings</th><th className="money-cell" style={{ background: slipTheme.soft, color: slipTheme.dark }}>Amount</th></tr></thead>
                  <tbody>
                    <tr><td>Basic Salary</td><td className="money-cell">{money.format(viewingPayroll.basicSalary || 0)}</td></tr>
                    {info.allowanceItems.map((a, idx) => (
                      <tr key={`${a.name}-${idx}`}><td>{a.name}</td><td className="money-cell">{money.format(a.amount || 0)}</td></tr>
                    ))}
                  </tbody>
                  <tfoot><tr><th>Gross Pay</th><th className="money-cell">{money.format(info.gross)}</th></tr></tfoot>
                </table>
                <table>
                  <thead><tr><th style={{ background: slipTheme.soft, color: slipTheme.dark }}>Deductions</th><th className="money-cell" style={{ background: slipTheme.soft, color: slipTheme.dark }}>Amount</th></tr></thead>
                  <tbody>
                    {info.deductionItems.length === 0 ? (
                      <tr><td>None</td><td className="money-cell">{money.format(0)}</td></tr>
                    ) : info.deductionItems.map((d, idx) => (
                      <tr key={`${d.label}-${idx}`}>
                        <td>{d.label}{printSetup.slipShowLoanBalance && d.remainingAfter !== undefined ? ` (Bal: ${money.format(d.remainingAfter)})` : ""}</td>
                        <td className="money-cell">{money.format(d.amount || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><th>Total Deductions</th><th className="money-cell">{money.format(viewingPayroll.deductions || 0)}</th></tr></tfoot>
                </table>
              </div>
              <footer>
                <div>
                  <span>Net pay ({printSetup.currencyCode})</span>
                  {printSetup.slipShowAmountInWords && <small className="slip-words-inline">{amountToWords(info.net, printSetup.currencyWords)}</small>}
                </div>
                <strong style={{ color: slipTheme.accent }}>{money.format(info.net)}</strong>
              </footer>
            </div>
          </Modal>
        );
      })()}

      {generatePayrollDraft && (
        <Modal title={`Generate payroll - ${generatePayrollDraft.month || selectedPayrollMonth}`} onClose={() => { setGeneratePayrollDraft(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={generatePayrollForMonth}>
            {formError && <p className="error full-span">{formError}</p>}
            <label>Month
              <select value={generatePayrollDraft.month || selectedPayrollMonth} onChange={(event) => setGeneratePayrollDraft({ ...generatePayrollDraft, month: event.target.value })}>
                {monthOptions.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
            <label>Paid date
              <input required type="date" value={generatePayrollDraft.paidDate || ""} onChange={(event) => setGeneratePayrollDraft({ ...generatePayrollDraft, paidDate: event.target.value })} />
            </label>
            <label className="full-span">Initial status
              <select value={generatePayrollDraft.statusMode || "auto"} onChange={(event) => setGeneratePayrollDraft({ ...generatePayrollDraft, statusMode: event.target.value })}>
                <option value="auto">Automatic (based on paid date)</option>
                <option value="pending">Pending (wait for disbursement approval)</option>
                <option value="paid">Paid immediately</option>
              </select>
            </label>
            <label className="checkbox-row full-span">
              <input
                type="checkbox"
                checked={Boolean(generatePayrollDraft.applyLoans)}
                onChange={(event) => setGeneratePayrollDraft({ ...generatePayrollDraft, applyLoans: event.target.checked })}
              />
              Apply monthly loan deductions to active loan balances automatically
            </label>
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Sparkles size={17} />} Generate payroll</button>
          </form>
        </Modal>
      )}

      {editingEmployee && (
        <Modal title={`Edit employee - ${editingEmployee.fullName || "-"}`} onClose={() => { setEditingEmployee(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveEmployeeEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {employeeFormFields(editingEmployee, setEditingEmployee)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save employee</button>
          </form>
        </Modal>
      )}

      {showEmployeeForm && (
        <Modal title="Add employee" onClose={() => { setShowEmployeeForm(false); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveEmployee}>
            {formError && <p className="error full-span">{formError}</p>}
            {employeeFormFields(employeeForm, setEmployeeForm)}
            <button className="primary full-span" disabled={!schoolId || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save employee</button>
          </form>
        </Modal>
      )}

      {editingSetup && (
        <Modal title={`Edit setup - ${editingSetup.name || "-"}`} onClose={() => { setEditingSetup(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveSetupEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {setupFormFields(editingSetup, setEditingSetup)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save setup</button>
          </form>
        </Modal>
      )}

      {editingBank && (
        <Modal title={`Edit bank - ${editingBank.name || "-"}`} onClose={() => { setEditingBank(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveBankEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {bankFormFields(editingBank, setEditingBank)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save bank</button>
          </form>
        </Modal>
      )}

      {editingContribution && (
        <Modal title={`Edit contribution - ${editingContribution.name || "-"}`} onClose={() => { setEditingContribution(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveContributionEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {contributionFormFields(editingContribution, setEditingContribution)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save contribution</button>
          </form>
        </Modal>
      )}

      {showContributionForm && (
        <Modal title="Add contribution" onClose={() => { setShowContributionForm(false); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveContribution}>
            {formError && <p className="error full-span">{formError}</p>}
            {contributionFormFields(contributionForm, setContributionForm)}
            <button className="primary full-span" disabled={!schoolId || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save contribution</button>
          </form>
          <div className="modal-actions full-span">
            <button className="secondary" type="button" onClick={() => setShowSavedContributions((current) => !current)}>
              <ReceiptText size={17} /> {showSavedContributions ? "Hide saved contributions" : "View saved contributions"}
            </button>
          </div>
          {showSavedContributions && (
            <DataTable loading={setupLoading} loadingText="Loading saved contributions..." columns={["Contribution name", "Acronym", "Type", "Mode", "Value", "Actions"]} rows={savedContributionItems.map((item) => [
              item.name || "-",
              item.acronym || "-",
              contributionTypeLabel(item),
              item.calculation === "percent" ? "%" : "Fixed amount",
              contributionValueLabel(item),
              canWritePayroll ? <div className="table-actions"><button className="icon-button" onClick={() => { setFormError(""); setEditingContribution(item); }} title="Edit contribution"><Pencil size={17} /></button><button className="icon-button danger-button" onClick={() => requestDeletePayrollDoc("payrollSettings", item, item.name || "contribution")} title="Delete contribution"><Trash2 size={17} /></button></div> : "-",
            ])} />
          )}
        </Modal>
      )}

      {employeeContributionTarget && (
        <Modal title={`Add contribution - ${employeeContributionTarget.fullName || "-"}`} onClose={() => { setEmployeeContributionTarget(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveEmployeeContribution}>
            {formError && <p className="error full-span">{formError}</p>}
            <label className="full-span">Contribution
              <select value={employeeContributionForm.sourceContributionId || "manual"} onChange={(event) => updateEmployeeContributionSource(event.target.value)}>
                <option value="manual">Manual input</option>
                {availableContributionsForEmployee(employeeContributionTarget).map((item) => <option key={item.id} value={item.id}>{item.acronym || item.name} - {item.name}</option>)}
              </select>
            </label>
            {employeeContributionForm.sourceContributionId === "manual" && (
              <>
                <label>Contribution name<input required value={employeeContributionForm.name || ""} onChange={(event) => setEmployeeContributionForm({ ...employeeContributionForm, name: event.target.value })} /></label>
                <label>Acronym<input required value={employeeContributionForm.acronym || ""} onChange={(event) => setEmployeeContributionForm({ ...employeeContributionForm, acronym: event.target.value.toUpperCase() })} /></label>
                <label className="full-span">Description<input value={employeeContributionForm.description || ""} onChange={(event) => setEmployeeContributionForm({ ...employeeContributionForm, description: event.target.value })} /></label>
              </>
            )}
            {employeeContributionForm.sourceContributionId !== "manual" && (
              <>
                <label>Contribution name<input readOnly value={employeeContributionForm.name || ""} /></label>
                <label>Acronym<input readOnly value={employeeContributionForm.acronym || ""} /></label>
                <label className="full-span">Description<input readOnly value={employeeContributionForm.description || ""} /></label>
              </>
            )}
            <label>Amount<input required type="number" min="1" value={employeeContributionForm.amount ?? ""} onChange={(event) => setEmployeeContributionForm({ ...employeeContributionForm, amount: event.target.value })} /></label>
            <button className="primary full-span" disabled={!schoolId || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save employee contribution</button>
          </form>
        </Modal>
      )}

      {managingContribEmployee && (() => {
        const assigned = employeeAssignedContributions(managingContribEmployee);
        return (
          <Modal title={`Manage contributions - ${managingContribEmployee.fullName}`} onClose={() => { setManagingContribEmployee(null); setEditingDirectContrib(null); setFormError(""); }}>
            <div className="form-stack">
              {formError && <p className="error">{formError}</p>}
              <DataTable
                loading={setupLoading || employeeContributionsLoading}
                loadingText="Loading employee contributions..."
                columns={["Contribution", "Kind", "Amount", "Actions"]}
                rows={assigned.map((item) => [
                  `${item.acronym ? `${item.acronym} - ` : ""}${item.name || "-"}`,
                  item.automatic ? "Mandatory (Auto)" : "Optional / Direct",
                  money.format(item.computedAmount || 0),
                  item.automatic ? (
                    <span className="empty-inline">Rule-managed</span>
                  ) : canWritePayroll ? (
                    <div className="table-actions">
                      <button className="icon-button" type="button" onClick={() => { setFormError(""); setEditingDirectContrib({ ...item }); }} title="Edit"><Pencil size={16} /></button>
                      <button className="icon-button danger-button" type="button" onClick={() => requestDeletePayrollDoc("payrollContributions", item, item.name || "contribution")} title="Remove"><Trash2 size={16} /></button>
                    </div>
                  ) : "-",
                ])}
              />
              {editingDirectContrib && (
                <form className="form-grid" onSubmit={saveDirectContributionEdit}>
                  <label>Name<input required value={editingDirectContrib.name || ""} onChange={(e) => setEditingDirectContrib({ ...editingDirectContrib, name: e.target.value })} /></label>
                  <label>Acronym<input required value={editingDirectContrib.acronym || ""} onChange={(e) => setEditingDirectContrib({ ...editingDirectContrib, acronym: e.target.value.toUpperCase() })} /></label>
                  <label>Amount<input required type="number" min="1" value={editingDirectContrib.amount ?? ""} onChange={(e) => setEditingDirectContrib({ ...editingDirectContrib, amount: e.target.value })} /></label>
                  <div className="row-actions full-span">
                    <button className="primary action-button" type="submit" disabled={busyAction}>{busyAction ? <Loader small /> : null} Save change</button>
                    <button className="action-button secondary-button" type="button" onClick={() => setEditingDirectContrib(null)}>Cancel</button>
                  </div>
                </form>
              )}
              {canWritePayroll && (
                <div className="modal-actions">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => {
                      const target = managingContribEmployee;
                      setManagingContribEmployee(null);
                      openEmployeeContribution(target);
                    }}
                  >
                    <Plus size={16} /> Add contribution to {managingContribEmployee.firstName || "employee"}
                  </button>
                </div>
              )}
            </div>
          </Modal>
        );
      })()}

      {editingLoan && (
        <Modal title={`Edit loan - ${editingLoan.lender || "-"}`} onClose={() => { setEditingLoan(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={saveLoanEdit}>
            {formError && <p className="error full-span">{formError}</p>}
            {loanFormFields(editingLoan, setEditingLoan)}
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Pencil size={17} />} Save loan</button>
          </form>
        </Modal>
      )}

      {loanPaymentTarget && (
        <Modal title={`Record loan payment - ${loanPaymentTarget.lender}`} onClose={() => { setLoanPaymentTarget(null); setFormError(""); }}>
          <form className="form-grid" onSubmit={recordLoanPayment}>
            {formError && <p className="error full-span">{formError}</p>}
            <div className="payroll-live-net full-span">
              <span>Remaining balance</span>
              <strong>{money.format(loanRemainingBalance(loanPaymentTarget))}</strong>
            </div>
            <label className="full-span">Payment amount (TZS)
              <input
                required
                type="number"
                min="1"
                max={loanRemainingBalance(loanPaymentTarget)}
                value={loanPaymentAmount}
                onChange={(event) => setLoanPaymentAmount(event.target.value)}
              />
            </label>
            <button className="primary full-span" disabled={busyAction}>{busyAction ? <Loader small /> : <Wallet size={17} />} Record repayment</button>
          </form>
        </Modal>
      )}

      {view === "payroll_dashboard" && (() => {
        const monthGenerated = allMonthPayrollRows.filter((item) => item.generated);
        return (
          <>
            <div className="overview-hero payroll-hero">
              <div>
                <span><BadgeDollarSign size={17} /> {currentSchool?.name ? `${currentSchool.name} · ` : ""}Payroll workspace · {selectedPayrollMonth} {year}</span>
                <h2>{money.format(monthGenerated.reduce((sum, item) => sum + payrollNet(item), 0))}</h2>
                <p>
                  {monthGenerated.length} of {activeEmployees.length} active employees generated ·{" "}
                  {monthGenerated.filter((item) => payrollDisplayStatus(item) === "paid").length} paid ·{" "}
                  {pendingGeneratedInMonth.length} pending
                </p>
              </div>
              <div className="payroll-hero-controls">
                <select value={monthFilter} onChange={(event) => setMonthFilter(event.target.value)} aria-label="Select dashboard month">
                  {monthOptions.map((month) => <option key={month} value={month}>{month}</option>)}
                </select>
                {onNavigate && (
                  <button type="button" className="primary" onClick={() => onNavigate("payroll_records")}>
                    <Banknote size={17} /> Open Payroll Run
                  </button>
                )}
                <button
                  type="button"
                  className="action-button secondary-button"
                  onClick={() => printFullPayrollReport(monthGenerated.length ? monthGenerated : allMonthPayrollRows, `Payroll Register · ${selectedPayrollMonth} ${year}`)}
                  disabled={allMonthPayrollRows.length === 0}
                >
                  <Printer size={16} /> Print Payroll
                </button>
                <button
                  type="button"
                  className="action-button secondary-button"
                  onClick={() => printSalarySlipsList(monthGenerated)}
                  disabled={monthGenerated.length === 0}
                >
                  <FileDown size={16} /> All Slips ({monthGenerated.length})
                </button>
                <div className="overview-meter" style={{ "--progress": `${Math.min((monthGenerated.length / Math.max(activeEmployees.length, 1)) * 100, 100)}%` }}>
                  <strong>{activeEmployees.length}</strong>
                  <span>Employees</span>
                </div>
              </div>
            </div>

            {setupItems.length === 0 && previousYearSettings.length > 0 && canWritePayroll && (
              <div className="payroll-banner payroll-banner-info">
                <span>No banks or salary setup rules saved for {year} yet ({previousYearSettings.length} available from {Number(year) - 1}).</span>
                <button type="button" className="action-button secondary-button compact-button" onClick={importPreviousYearPayrollSetup} disabled={busyAction}>
                  {busyAction ? <Loader small /> : <Sparkles size={14} />} Import {Number(year) - 1} setup & loans
                </button>
              </div>
            )}

            <div className="stats-grid">
              <div className="stat"><UsersRound /><span>Active employees</span><strong>{activeEmployees.length}</strong><small>{inactiveEmployees.length} inactive</small></div>
              <div className="stat"><ReceiptText /><span>Salary setup</span><strong>{salarySetupItems.length}</strong><small>{salarySetupItems.filter((item) => item.required).length} automatic items</small></div>
              <div className="stat"><CircleDollarSign /><span>Mandatory contributions</span><strong>{money.format(totalMandatoryContributions)}</strong><small>{mandatoryContributionItems.length} saved rules</small></div>
              <div className="stat"><BadgeDollarSign /><span>Active loans</span><strong>{activeLoans.length}</strong><small>{money.format(activeLoans.reduce((sum, item) => sum + loanRemainingBalance(item), 0))} outstanding</small></div>
            </div>

            <div className="two-col payroll-grid">
              <Panel title={`Bank disbursement (${selectedPayrollMonth})`}>
                <DataTable
                  loading={payrollDataLoading}
                  loadingText="Loading bank disbursements..."
                  columns={["Bank", "Staff", "Total Net", "Paid"]}
                  rows={bankDisbursements.map((item) => [
                    item.bank,
                    item.count,
                    money.format(item.net),
                    money.format(item.paidNet),
                  ])}
                />
              </Panel>

              <Panel
                title={`Salary slips (${selectedPayrollMonth})`}
                actions={onNavigate ? <button type="button" className="action-button secondary-button" onClick={() => onNavigate("payroll_slips")}>View all slips</button> : null}
              >
                <DataTable
                  loading={payrollDataLoading}
                  loadingText="Loading salary slips..."
                  columns={["Employee", "Gross", "Deductions", "Net", "Status"]}
                  rows={monthGenerated.slice(0, 8).map((item) => {
                    const st = payrollDisplayStatus(item);
                    return [
                      item.staffName || "-",
                      money.format(payrollGross(item)),
                      money.format(item.deductions || 0),
                      money.format(payrollNet(item)),
                      <span className={`status-pill status-${st}`}>{payrollStatusLabels[st] || st}</span>,
                    ];
                  })}
                />
              </Panel>
            </div>
          </>
        );
      })()}

      {view === "payroll_employees" && (
        <div className="grid">
          <Panel
            title={`Employees (${visibleEmployees.length})`}
            actions={(
              <div className="payroll-actions">
                <select value={employeeStatusFilter} onChange={(e) => setEmployeeStatusFilter(e.target.value)}>
                  <option value="all">All ({employees.length})</option>
                  <option value="active">Active ({activeEmployees.length})</option>
                  <option value="inactive">Inactive ({inactiveEmployees.length})</option>
                </select>
                <div className="search panel-search">
                  <Search size={16} />
                  <input placeholder="Search name, ID, TIN, role, bank" value={employeeSearch} onChange={(e) => setEmployeeSearch(e.target.value)} />
                </div>
                {canWritePayroll && (
                  <button className="primary" type="button" onClick={() => { setFormError(""); setShowEmployeeForm(true); }} disabled={!schoolId}>
                    <Plus size={17} /> Add employee
                  </button>
                )}
              </div>
            )}
          >
            {employeesError && <p className="error">{employeesError}</p>}
            <DataTable
              loading={payrollDataLoading}
              loadingText="Loading employees..."
              columns={["Staff ID", "Staff name", "Role / Dept", "Type", "Bank & Account", "Basic Salary", "Est. Net Pay", "Status", "Actions"]}
              rows={visibleEmployees.map((item) => {
                const isInactive = item.status === "inactive";
                const estDraft = payrollDraftForEmployee(item, selectedPayrollMonth);
                return [
                  item.staffId || item.employeeNo || item.tin || "-",
                  <div className="payroll-staff-cell">
                    <strong>{item.fullName || [item.firstName, item.secondName, item.lastName].filter(Boolean).join(" ") || "-"}</strong>
                    {item.phone && <small>{item.phone}{item.tin ? ` · TIN: ${item.tin}` : ""}</small>}
                  </div>,
                  [item.role, item.department].filter(Boolean).join(" · ") || "-",
                  item.employmentType || "Permanent",
                  [item.bankName, item.bankAccount].filter(Boolean).join(" - ") || "-",
                  money.format(item.basicSalary || 0),
                  <strong>{money.format(payrollNet(estDraft))}</strong>,
                  <span className={`status-pill ${isInactive ? "status-disabled" : "status-approved"}`}>{isInactive ? "Inactive" : "Active"}</span>,
                  canWritePayroll ? (
                    <div className="table-actions">
                      <button className="icon-button" onClick={() => openEditEmployeeModal(item)} title="Edit employee"><Pencil size={17} /></button>
                      <button
                        className="icon-button"
                        onClick={() => toggleEmployeeStatus(item)}
                        title={isInactive ? "Activate employee" : "Deactivate employee"}
                      >
                        {isInactive ? <UserCheck size={17} /> : <UserX size={17} />}
                      </button>
                      <button className="icon-button danger-button" onClick={() => requestDeletePayrollDoc("payrollEmployees", item, item.fullName || "employee")} title="Delete employee"><Trash2 size={17} /></button>
                    </div>
                  ) : "-",
                ];
              })}
            />
          </Panel>
        </div>
      )}

      {view === "payroll_setup" && (
        <div className="two-col payroll-grid">
          {canWritePayroll && (
            <Panel title={`Salary setup - ${year}`}>
              <form className="form-grid" onSubmit={saveSetup}>
                {formError && <p className="error full-span">{formError}</p>}
                {setupFormFields(setupForm, setSetupForm)}
                <button className="primary full-span" disabled={!schoolId || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save setup</button>
              </form>
            </Panel>
          )}
          <Panel
            title="Salary setup"
            className={canWritePayroll ? "" : "full-span"}
            actions={canWritePayroll ? (
              <div className="payroll-actions">
                {salarySetupItems.length === 0 && (previousYearSettings.some((i) => !["bank", "contribution"].includes(i.itemType)) || previousYearEmployeeContributions.length > 0 || previousYearActiveLoans.length > 0) && (
                  <button type="button" className="action-button secondary-button compact-button" onClick={importPreviousYearPayrollSetup} disabled={busyAction}>
                    {busyAction ? <Loader small /> : <Sparkles size={14} />} Import {Number(year) - 1} setup
                  </button>
                )}
                {nextYearIsAvailable && (
                  <button type="button" className="primary compact-button" onClick={requestRegisterPayrollNextYear} disabled={!schoolId || busyAction}>
                    {busyAction ? <Loader small /> : <Plus size={14} />} Register payroll setup in {nextAcademicYear}
                  </button>
                )}
                {isSuperAdmin && transferTargetSchools.length > 0 && (
                  <button
                    type="button"
                    className="action-button secondary-button compact-button"
                    onClick={() => {
                      setFormError("");
                      setPayrollTransferTargetId(transferTargetSchools[0]?.id || "");
                      setPayrollTransferOpen(true);
                    }}
                    disabled={!schoolId || busyAction}
                  >
                    <ArrowRight size={14} /> Transfer setup
                  </button>
                )}
              </div>
            ) : null}
          >
            {setupError && <p className="error">{setupError}</p>}
            <DataTable loading={payrollDataLoading} loadingText="Loading salary setup..." columns={["Name", "Type", "Calculation", "Amount", "Auto", "Actions"]} rows={salarySetupItems.map((item) => [
              item.name || "-",
              salarySetupTypes[item.itemType] || item.itemType || "-",
              item.calculation === "percent" ? `Percent (${item.calcBase === "gross" ? "Gross" : "Basic"})` : "Fixed",
              item.calculation === "percent" ? `${Number(item.amount || 0)}%` : money.format(item.amount || 0),
              item.required ? "Yes" : "No",
              canWritePayroll ? <div className="table-actions"><button className="icon-button" onClick={() => { setFormError(""); setEditingSetup(item); }} title="Edit setup"><Pencil size={17} /></button><button className="icon-button danger-button" onClick={() => requestDeletePayrollDoc("payrollSettings", item, item.name || "setup")} title="Delete setup"><Trash2 size={17} /></button></div> : "-",
            ])} />
          </Panel>
        </div>
      )}

      {view === "payroll_banks" && (
        <div className="two-col payroll-grid">
          {canWritePayroll && (
            <Panel title="Bank setup">
              <form className="form-grid" onSubmit={saveBank}>
                {formError && <p className="error full-span">{formError}</p>}
                {bankFormFields(bankForm, setBankForm)}
                <button className="primary full-span" disabled={!schoolId || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save bank</button>
              </form>
            </Panel>
          )}
          <Panel
            title="Banks"
            className={canWritePayroll ? "" : "full-span"}
            actions={canWritePayroll && yearBanks.length === 0 && previousYearSettings.some((i) => i.itemType === "bank") ? (
              <button type="button" className="action-button secondary-button compact-button" onClick={importPreviousYearPayrollSetup} disabled={busyAction}>
                {busyAction ? <Loader small /> : <Sparkles size={14} />} Import {Number(year) - 1} banks
              </button>
            ) : null}
          >
            {setupError && <p className="error">{setupError}</p>}
            <DataTable loading={payrollDataLoading} loadingText="Loading banks..." columns={["Full bank name", "Acronym", "Actions"]} rows={payrollBanks.map((item) => [
              item.bankFullName || item.name || "-",
              item.acronym || item.bankCode || item.shortName || item.bankShortName || "-",
              canWritePayroll && Number(item.year) === Number(year) ? <div className="table-actions"><button className="icon-button" onClick={() => { setFormError(""); setEditingBank(item); }} title="Edit bank"><Pencil size={17} /></button><button className="icon-button danger-button" onClick={() => requestDeletePayrollDoc("payrollSettings", item, item.name || "bank")} title="Delete bank"><Trash2 size={17} /></button></div> : "-",
            ])} />
          </Panel>
        </div>
      )}

      {view === "payroll_contributions" && (
        <div className="grid">
          <Panel
            title="Employee contributions"
            actions={(
              <div className="payroll-actions">
                <div className="search panel-search">
                  <Search size={16} />
                  <input placeholder="Search staff or contribution" value={contribSearch} onChange={(e) => setContribSearch(e.target.value)} />
                </div>
                {canWritePayroll && (
                  <button className="primary" type="button" onClick={() => { setFormError(""); setShowContributionForm(true); }} disabled={!schoolId}>
                    <Plus size={17} /> Contribution rules ({savedContributionItems.length})
                  </button>
                )}
              </div>
            )}
          >
            {(setupError || employeeContributionsError) && <p className="error">{setupError || employeeContributionsError}</p>}
            <DataTable loading={payrollDataLoading} loadingText="Loading contributions..." columns={["Staff name", "Basic Salary", "Contributions", "Total deductions", "Actions"]} rows={visibleContribEmployees.map((employee) => {
              const assignedContributions = employeeAssignedContributions(employee);
              const total = assignedContributions.reduce((sum, item) => sum + item.computedAmount, 0);
              return [
                employee.fullName || [employee.firstName, employee.secondName, employee.lastName].filter(Boolean).join(" ") || "-",
                money.format(employee.basicSalary || 0),
                employeeContributionDisplay(employee),
                money.format(total),
                canWritePayroll ? (
                  <div className="table-actions">
                    <button className="icon-button" type="button" onClick={() => openEmployeeContribution(employee)} title="Add contribution"><Plus size={17} /></button>
                    <button className="icon-button" type="button" onClick={() => { setFormError(""); setManagingContribEmployee(employee); }} title="Manage contributions"><SlidersHorizontal size={17} /></button>
                  </div>
                ) : "-",
              ];
            })} />
          </Panel>
        </div>
      )}

      {view === "payroll_loans" && (
        <>
          <div className="payment-summary-strip payroll-summary-strip">
            <div><span>Total principal</span><strong>{money.format(loans.reduce((sum, item) => sum + Number(item.principal || 0), 0))}</strong></div>
            <div><span>Total repaid</span><strong>{money.format(loans.reduce((sum, item) => sum + Number(item.paidAmount || 0), 0))}</strong></div>
            <div><span>Outstanding balance</span><strong>{money.format(activeLoans.reduce((sum, item) => sum + loanRemainingBalance(item), 0))}</strong></div>
            <div><span>Monthly deductions</span><strong>{money.format(activeLoans.reduce((sum, item) => sum + Math.min(Number(item.monthlyDeduction || 0), loanRemainingBalance(item)), 0))}</strong></div>
          </div>
          <div className="two-col payroll-grid">
            {canWritePayroll && (
              <Panel title="Register loan">
                <form className="form-grid" onSubmit={saveLoan}>
                  {formError && <p className="error full-span">{formError}</p>}
                  {loanFormFields(loanForm, setLoanForm)}
                  <button className="primary full-span" disabled={!schoolId || activeEmployees.length === 0 || busyAction}>{busyAction ? <Loader small /> : <Plus size={17} />} Save loan</button>
                </form>
              </Panel>
            )}
            <Panel
              title="Loans"
              className={canWritePayroll ? "" : "full-span"}
              actions={(
                <div className="payroll-actions">
                  <select value={loanStatusFilter} onChange={(e) => setLoanStatusFilter(e.target.value)}>
                    <option value="all">All ({loans.length})</option>
                    <option value="active">Active ({activeLoans.length})</option>
                    <option value="closed">Closed ({loans.length - activeLoans.length})</option>
                  </select>
                  <div className="search panel-search">
                    <Search size={16} />
                    <input placeholder="Search employee or lender" value={loanSearch} onChange={(e) => setLoanSearch(e.target.value)} />
                  </div>
                </div>
              )}
            >
              {loansError && <p className="error">{loansError}</p>}
              <DataTable loading={payrollDataLoading} loadingText="Loading loans..." columns={["Employee", "Lender", "Principal", "Paid", "Balance", "Monthly", "Status", "Actions"]} rows={visibleLoans.map((item) => {
                const balance = loanRemainingBalance(item);
                return [
                  employeeName(employees, item.employeeId, item.employeeName || "-"),
                  item.lender || "-",
                  money.format(item.principal || 0),
                  money.format(item.paidAmount || 0),
                  money.format(balance),
                  money.format(item.monthlyDeduction || 0),
                  <span className={`status-pill status-${item.status === "closed" ? "disabled" : "approved"}`}>{loanStatusLabels[item.status] || item.status || "Active"}</span>,
                  canWritePayroll ? (
                    <div className="table-actions">
                      {balance > 0 && item.status !== "closed" && (
                        <button
                          className="icon-button"
                          onClick={() => { setFormError(""); setLoanPaymentTarget(item); setLoanPaymentAmount(String(Math.min(Number(item.monthlyDeduction || balance), balance))); }}
                          title="Record repayment"
                        >
                          <Wallet size={17} />
                        </button>
                      )}
                      <button className="icon-button" onClick={() => { setFormError(""); setEditingLoan({ ...item, startDate: dateInputValue(item.startAt) || todayDate() }); }} title="Edit loan"><Pencil size={17} /></button>
                      <button className="icon-button danger-button" onClick={() => requestDeletePayrollDoc("payrollLoans", item, item.lender || "loan")} title="Delete loan"><Trash2 size={17} /></button>
                    </div>
                  ) : "-",
                ];
              })} />
            </Panel>
          </div>
        </>
      )}

      {view === "payroll_slips" && (() => {
        const slip = selectedSlip();
        const info = slipDetails(slip);
        return (
          <div className="grid">
            <Panel
              title={`Salary slips (${filteredSlips.length})`}
              actions={(
                <div className="payroll-actions">
                  <select value={slipMonthFilter} onChange={(event) => { setSlipMonthFilter(event.target.value); setSelectedSlipId(""); }}>
                    <option value="all">All months ({payrolls.length})</option>
                    {monthOptions.map((m) => {
                      const count = payrolls.filter((p) => p.month === m).length;
                      return <option key={m} value={m}>{m}{count > 0 ? ` (${count})` : ""}</option>;
                    })}
                  </select>
                  <select value={selectedSlipId} onChange={(event) => setSelectedSlipId(event.target.value)}>
                    <option value="">Select employee slip</option>
                    {filteredSlips.map((item) => <option key={item.id} value={item.id}>{item.staffName} - {item.month}</option>)}
                  </select>
                  <select value={slipPrintLayout} onChange={(event) => setSlipPrintLayout(event.target.value)} aria-label="PDF print layout">
                    <option value="single">1 Slip / Page</option>
                    <option value="two_per_page">2 Slips / Page</option>
                  </select>
                  {filteredSlips.length > 0 && (
                    <button className="primary" type="button" onClick={() => printSalarySlipsList(filteredSlips, slipPrintLayout)}>
                      <Printer size={16} /> Download / Print ALL Slips ({filteredSlips.length})
                    </button>
                  )}
                  {onNavigate && (
                    <button className="action-button secondary-button" type="button" onClick={() => onNavigate("payroll_print_setup")}>
                      <SlidersHorizontal size={16} /> Print &amp; Slip Setup
                    </button>
                  )}
                </div>
              )}
            >
              {slip && info ? (
                <div className="two-col payroll-grid">
                  <div className="salary-slip-preview" style={{ borderTop: `4px solid ${slipTheme.accent}` }}>
                    <header>
                      <div className="slip-preview-brand">
                        {printSetup.showSchoolLogo && safeImageUrl(currentSchool?.logoURL) && (
                          <img className="slip-preview-logo" src={safeImageUrl(currentSchool.logoURL)} alt="" />
                        )}
                        <div>
                          <strong>{currentSchool?.name || "School"}</strong>
                          <span>{printSetup.slipTitle} · {slip.month} {year} · Ref: {buildSlipReference(slip, year)}</span>
                        </div>
                      </div>
                      <button className="action-button" type="button" onClick={() => printSalarySlipsList([slip], "single")}>
                        <FileDown size={17} /> Print / PDF Slip
                      </button>
                    </header>
                    <div className="slip-meta-grid">
                      <div><span>Employee</span><strong>{info.staffName}</strong></div>
                      <div><span>Staff ID / TIN</span><strong>{info.staffId} · {info.tin}</strong></div>
                      <div><span>Role / Dept</span><strong>{info.role} · {info.department}</strong></div>
                      <div><span>Bank</span><strong>{info.bank}</strong></div>
                      <div><span>Paid Date / Status</span><strong>{formatDate(slip.paidAt)} · {payrollStatusLabels[info.displayStatus] || info.displayStatus}</strong></div>
                    </div>
                    <div className="slip-breakdown-grid">
                      <table>
                        <thead><tr><th style={{ background: slipTheme.soft, color: slipTheme.dark }}>Earnings</th><th className="money-cell" style={{ background: slipTheme.soft, color: slipTheme.dark }}>Amount</th></tr></thead>
                        <tbody>
                          <tr><td>Basic Salary</td><td className="money-cell">{money.format(slip.basicSalary || 0)}</td></tr>
                          {info.allowanceItems.map((a, idx) => (
                            <tr key={`${a.name}-${idx}`}><td>{a.name}</td><td className="money-cell">{money.format(a.amount || 0)}</td></tr>
                          ))}
                        </tbody>
                        <tfoot><tr><th>Gross Pay</th><th className="money-cell">{money.format(info.gross)}</th></tr></tfoot>
                      </table>
                      <table>
                        <thead><tr><th style={{ background: slipTheme.soft, color: slipTheme.dark }}>Deductions</th><th className="money-cell" style={{ background: slipTheme.soft, color: slipTheme.dark }}>Amount</th></tr></thead>
                        <tbody>
                          {info.deductionItems.length === 0 ? (
                            <tr><td>No deductions</td><td className="money-cell">{money.format(0)}</td></tr>
                          ) : info.deductionItems.map((d, idx) => (
                            <tr key={`${d.label}-${idx}`}>
                              <td>{d.label}{printSetup.slipShowLoanBalance && d.remainingAfter !== undefined ? ` (Bal: ${money.format(d.remainingAfter)})` : ""}</td>
                              <td className="money-cell">{money.format(d.amount || 0)}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot><tr><th>Total Deductions</th><th className="money-cell">{money.format(slip.deductions || 0)}</th></tr></tfoot>
                      </table>
                    </div>
                    <footer>
                      <div>
                        <span>Net pay ({printSetup.currencyCode})</span>
                        {printSetup.slipShowAmountInWords && <small className="slip-words-inline">{amountToWords(info.net, printSetup.currencyWords)}</small>}
                      </div>
                      <strong style={{ color: slipTheme.accent }}>{money.format(info.net)}</strong>
                    </footer>
                  </div>
                  <div className="slip-employee-list">
                    <div className="slip-list-head">
                      <strong>Employees in filter ({filteredSlips.length})</strong>
                      <small>Click any row to preview</small>
                    </div>
                    <div className="slip-list-scroll">
                      {filteredSlips.map((item) => {
                        const isActive = slip?.id === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={`slip-list-item${isActive ? " active" : ""}`}
                            onClick={() => setSelectedSlipId(item.id)}
                          >
                            <div>
                              <strong>{item.staffName}</strong>
                              <span>{item.month} · {item.bankName || "-"}</span>
                            </div>
                            <strong>{money.format(payrollNet(item))}</strong>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : payrollDataLoading ? (
                <div className="loading-state-box">
                  <Loader />
                  <span>Loading salary slips...</span>
                </div>
              ) : (
                <div className="payroll-banner payroll-banner-info">
                  <span>No salary slips generated for {slipMonthFilter === "all" ? year : slipMonthFilter}. Select another month or generate payroll first.</span>
                  {payrolls.length > 0 && slipMonthFilter !== "all" && (
                    <button type="button" className="action-button secondary-button compact-button" onClick={() => setSlipMonthFilter("all")}>
                      Show all months ({payrolls.length})
                    </button>
                  )}
                </div>
              )}
            </Panel>
          </div>
        );
      })()}

      {view === "payroll_print_setup" && (
        <PayrollPrintSetup
          key={schoolId || "none"}
          schoolId={schoolId}
          currentSchool={currentSchool}
          year={year}
          monthOptions={monthOptions}
          payrolls={payrolls}
          employees={employees}
          savedSetup={savedPrintSetupDoc?.config || savedPrintSetupDoc || null}
          canWrite={canWritePayroll}
          onSaveSetup={savePayrollPrintSetup}
          onPrintHtml={openPrintIframe}
          encodeLogoFile={logoFileToDataUrl}
          formatMoney={(val) => money.format(val || 0)}
          formatDate={formatDate}
          payrollStatusLabels={payrollStatusLabels}
          payrollDisplayStatus={payrollDisplayStatus}
          reconcileBreakdown={reconcilePayrollBreakdown}
          payrollGross={payrollGross}
          payrollNet={payrollNet}
          payrollMonthIndex={payrollMonthIndex}
        />
      )}

      {view === "payroll_downloads" && (() => {
        const dlPayrolls = downloadMonthFilter === "all"
          ? payrolls
          : payrolls.filter((item) => item.month === downloadMonthFilter);
        const dlTitle = downloadMonthFilter === "all"
          ? `${printSetup.registerTitle || "FULL PAYROLL REGISTER"} · All Months ${year}`
          : `${printSetup.registerTitle || "PAYROLL REGISTER"} · ${downloadMonthFilter} ${year}`;
        return (
          <Panel
            title="Payroll downloads & PDF reports"
            actions={(
              <div className="payroll-actions">
                <select value={downloadMonthFilter} onChange={(e) => setDownloadMonthFilter(e.target.value)}>
                  <option value="all">All months ({year})</option>
                  {monthOptions.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                <select value={slipPrintLayout} onChange={(e) => setSlipPrintLayout(e.target.value)} aria-label="Slip layout">
                  <option value="single">1 Slip / Page</option>
                  <option value="two_per_page">2 Slips / Page</option>
                </select>
                {onNavigate && (
                  <button className="action-button secondary-button" type="button" onClick={() => onNavigate("payroll_print_setup")}>
                    <SlidersHorizontal size={16} /> Print &amp; Slip Setup
                  </button>
                )}
              </div>
            )}
          >
            <div className="page-actions">
              <button className="primary" type="button" onClick={() => printFullPayrollReport(dlPayrolls, dlTitle)} disabled={dlPayrolls.length === 0}>
                <Printer size={17} /> Print / Save Full Payroll PDF ({dlPayrolls.length})
              </button>
              <button className="primary" type="button" onClick={() => printSalarySlipsList(dlPayrolls, slipPrintLayout)} disabled={dlPayrolls.length === 0}>
                <FileDown size={17} /> Download / Print All Salary Slips PDF ({dlPayrolls.length})
              </button>
              <button className="button-link" type="button" onClick={() => downloadPayrollWorkbook("summary")} disabled={dlPayrolls.length === 0}>
                <Download size={17} /> Payroll summary Excel
              </button>
              <button className="button-link" type="button" onClick={() => downloadPayrollWorkbook("bank_schedule")} disabled={dlPayrolls.length === 0}>
                <Landmark size={17} /> Bank transfer schedule Excel
              </button>
              <button className="button-link" type="button" onClick={() => downloadPayrollWorkbook("contributions")} disabled={activeEmployees.length === 0}>
                <CircleDollarSign size={17} /> Contributions Excel
              </button>
              <button className="button-link" type="button" onClick={() => downloadPayrollWorkbook("employees")} disabled={employees.length === 0}>
                <UsersRound size={17} /> Employees master Excel
              </button>
            </div>
            <DataTable columns={["Report / File", "Records", "Use"]} rows={[
              ["Full Payroll Register (PDF)", dlPayrolls.length, "Printable/PDF complete payroll table across all employees with earnings, deductions, net pay, bank accounts & grand totals"],
              ["All Employees Salary Slips (PDF)", dlPayrolls.length, "Downloads/prints every employee's salary slip at once in one combined PDF document"],
              ["Payroll summary (Excel)", dlPayrolls.length, "Monthly payroll audit with role, bank, gross, deductions, net pay, and grand totals"],
              ["Bank transfer schedule (Excel)", dlPayrolls.length, "Ready-to-upload bank transfer schedule with account numbers and net pay"],
              ["Contributions report (Excel)", activeEmployees.length, "Breakdown of mandatory and optional contributions per employee"],
              ["Employees master list (Excel)", employees.length, "Staff roster with role, department, TIN, phone, salary, and bank details"],
            ]} />
          </Panel>
        );
      })()}

      {view === "payroll_records" && payrollRecordsView()}

      {payrollTransferOpen && (
        <Modal title={`Transfer payroll setup - ${year}`} onClose={() => !busyAction && setPayrollTransferOpen(false)}>
          <form className="form-stack" onSubmit={transferPayrollSetupToSchool}>
            <label>Destination school
              <select required value={payrollTransferTargetId} onChange={(e) => setPayrollTransferTargetId(e.target.value)}>
                <option value="">Select school</option>
                {transferTargetSchools.map((school) => (
                  <option key={school.id} value={school.id}>{school.name}</option>
                ))}
              </select>
            </label>
            <p className="empty-inline">Copies payroll salary setup rules, payroll banks, and contribution rules for {year}. Employees, loans, and payroll runs are not copied.</p>
            {formError && <p className="error">{formError}</p>}
            <button className="primary" disabled={!payrollTransferTargetId || busyAction}>
              {busyAction ? <Loader small /> : <ArrowRight size={17} />} Transfer payroll setup
            </button>
          </form>
        </Modal>
      )}
    </section>
  );
}

