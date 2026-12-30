    (() => {
      "use strict";
      const isBrowserTest = !window.accountsStorage;
      const BROWSER_STATE_KEY = "locum.testing.accounts.v1";
      const APP_VERSION = "1.3.3";
      const CURRENCY_CODES = ["GBP", "EUR", "USD", "CAD", "AUD", "NZD", "CHF", "JPY", "CNY", "INR", "SGD", "HKD", "ZAR", "AED", "SEK", "NOK", "DKK", "PLN", "BRL"];
      const COUNTRY_SUGGESTIONS = ["Scotland", "England", "Wales", "Northern Ireland", "Ireland", "United States", "Canada", "Australia", "New Zealand"];
      const initialState = {
        version: 1,
        settings: {
          currency: "GBP",
          country: "Scotland",
          taxInputs: {},
          companyName: "",
          companyNumber: "",
          accountingYearStartMonth: 8,
          accountingYearStartDay: 1
        },
        income: [],
        expenses: [],
        salary: [],
        dividends: [],
        pension: [],
        taxes: []
      };
      let state = structuredClone(initialState);
      let currentView = "overview";
      let currentYear = currentAccountingYear();
      let searchTerm = "";
      let invoiceNumberFilter = "";
      let incomeFilter = "all";
      let editing = null;
      let toastTimer;
      let saveFailure = "";
      let isSaving = false;
      let lastSavedState = null;
      let desktopStorageInfo = null;
      let storageLoadFailed = false;

      const taxModule = window.LocumTax.createTaxModule({
        getState: () => state,
        yearBounds,
        localDate,
        currencySymbol,
        money,
        dateText,
        currentAccountingYear,
        taxYearForAccountingYear,
        getCurrentYear: () => currentYear,
        canCalculateTaxEstimates,
        taxCalculationNotice,
        esc
      });
      const { TAX_YEARS, taxInput, estimatePersonalTax, estimateCompanyTax, renderTaxEstimates } = taxModule;
      const exportModule = window.LocumExports.createExportModule({
        getState: () => state,
        getCurrentYear: () => currentYear,
        yearBounds,
        withinYear,
        isFutureWork,
        currencySymbol,
        getDesktopStorageInfo: () => desktopStorageInfo,
        isBrowserTest,
        showToast,
        esc
      });
      const { exportWorkbook, exportJsonBackupFile } = exportModule;

      function uid() { return (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)); }
      function currencySymbol(currency = state.settings.currency) {
        return new Intl.NumberFormat("en-GB", { style: "currency", currency }).formatToParts(0).find(part => part.type === "currency").value;
      }
      function money(value) { return new Intl.NumberFormat("en-GB", { style: "currency", currency: state.settings.currency }).format(Number(value) || 0); }
      function isScottishCountry() { return String(state.settings.country || "").trim().toLocaleLowerCase("en-GB") === "scotland"; }
      function canCalculateTaxEstimates() { return isScottishCountry() && state.settings.currency === "GBP"; }
      function taxCalculationNotice() {
        if (!isScottishCountry()) {
          return `Tax calculations are currently supported for Scottish businesses only. They are disabled for ${state.settings.country}.`;
        }
        return `Tax calculations require GBP and are currently supported for Scottish businesses only. They are disabled while ${state.settings.currency} is selected; currency changes do not convert existing amounts.`;
      }
      function dateText(value) {
        if (!value) return "—";
        const date = new Date(value + "T12:00:00");
        return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(date);
      }
      function esc(value) {
        return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
      }
      function yearBounds(year = currentYear) {
        return accountingPeriodBounds(year);
      }
      function currentAccountingYear() {
        const calendarYear = new Date().getFullYear();
        const startYear = localDate() >= accountingYearStartDate(calendarYear) ? calendarYear : calendarYear - 1;
        return accountingYearLabel(startYear);
      }
      function withinYear(date, year = currentYear) {
        const [start, end] = yearBounds(year);
        return date >= start && date <= end;
      }
      function accountingYearLabel(startYear) {
        const month = Number(state.settings.accountingYearStartMonth);
        const day = Number(state.settings.accountingYearStartDay);
        const end = new Date(startYear + 1, month - 1, day);
        end.setDate(end.getDate() - 1);
        return end.getFullYear() === startYear
          ? String(startYear)
          : `${startYear}-${String(end.getFullYear()).slice(-2)}`;
      }
      function taxYearForAccountingYear(year) {
        const startYear = Number(year.slice(0, 4));
        return `${startYear}-${String(startYear + 1).slice(-2)}`;
      }
      function accountingYearStartDate(startYear) {
        const month = String(state.settings.accountingYearStartMonth).padStart(2, "0");
        const day = String(state.settings.accountingYearStartDay).padStart(2, "0");
        return `${startYear}-${month}-${day}`;
      }
      function accountingPeriodBounds(year = currentYear) {
        const startYear = Number(year.slice(0, 4));
        const month = Number(state.settings.accountingYearStartMonth);
        const day = Number(state.settings.accountingYearStartDay);
        const end = new Date(startYear + 1, month - 1, day);
        end.setDate(end.getDate() - 1);
        return [accountingYearStartDate(startYear), localDate(end)];
      }
      function dataKeyForView(key) { return key === "tax" ? "taxes" : key; }
      function recordsForPeriod(key) { return state[dataKeyForView(key)].filter(item => withinYear(item.date)); }
      function validState(value) {
        return value && value.version === 1 && ["income", "expenses", "dividends", "pension"].every(k => Array.isArray(value[k])) &&
          (!Object.hasOwn(value, "salary") || Array.isArray(value.salary)) &&
          value.settings && typeof value.settings === "object" && !Array.isArray(value.settings);
      }
      function moveHmrcExpensesToTaxRegister() {
        const hmrcExpenses = state.expenses.filter(item => /\bhmrc\b|corporation\s+tax/i.test(`${item.description || ""} ${item.category || ""}`));
        for (const expense of hmrcExpenses) {
          const description = String(expense.description || "").trim() || "HMRC";
          const taxType = /corporation\s+tax/i.test(description)
            ? "Corporation Tax"
            : /\bpaye\b/i.test(description) ? "PAYE / National Insurance" : "Other tax";
          state.taxes.push({
            id: uid(),
            taxType,
            period: "Moved from expenses",
            date: expense.date,
            amount: Number(expense.amount) || 0,
            datePaid: expense.date,
            notes: `Original expense: ${description}${expense.notes ? ` · ${expense.notes}` : ""}`
          });
        }
        state.expenses = state.expenses.filter(item => !hmrcExpenses.includes(item));
        return hmrcExpenses.length;
      }
      function markHistoricalExpensesAllowable() {
        let updated = 0;
        for (const expense of state.expenses) {
          if (expense.date && expense.date <= localDate()) {
            expense.taxTreatment = "Allowable";
            updated++;
          }
        }
        return updated;
      }
      function expenseCategoryFor(description) {
        const text = String(description || "");
        if (/accountant|accountancy|accounting/i.test(text)) return "Accountant fees";
        if (/insurance|indemnity|malpractice/i.test(text)) return "Insurance";
        if (/monzo|bank|charge|interest|transaction fee/i.test(text)) return "Bank charges";
        if (/\bbus\b|train|taxi|fuel|petrol|diesel|parking|mileage|travel|hotel|flight|transport|toll|stagecoach/i.test(text)) return "Travel";
        if (/equipment|instrument|ophthalm|optical|lens|glasses|spectacle|frame|computer|laptop|tablet|printer|clinical|repair/i.test(text)) return "Equipment";
        if (/training|course|cpd|conference|seminar|webinar|education/i.test(text)) return "Training";
        if (/software|office|subscription|microsoft|adobe|internet|phone|mobile|broadband|stationery|postage|hosting/i.test(text)) return "Office & software";
        if (/aop|goc|membership|registration|professional|licen[cs]e|annual fee|legal|disclosure scotland/i.test(text)) return "Professional fees";
        return "Other";
      }
      function categorizeExistingExpenses() {
        for (const expense of state.expenses) expense.category = expenseCategoryFor(expense.description);
      }
      function recategorizeAccountantExpenses() {
        for (const expense of state.expenses) {
          if (/accountant|accountancy|accounting/i.test(expense.description || "")) expense.category = "Accountant fees";
        }
      }
      async function loadData() {
        if (isBrowserTest) {
          const saved = localStorage.getItem(BROWSER_STATE_KEY);
          if (!saved) return structuredClone(initialState);
          const parsed = JSON.parse(saved);
          if (!validState(parsed)) throw new Error("The browser testing data is not a supported dashboard backup. Import a valid JSON backup from Settings.");
          desktopStorageInfo = { dataDirectory: "This browser only · testing data", backupCount: 0 };
          return parsed;
        }
        const result = await window.accountsStorage.load();
        desktopStorageInfo = result.info;
        if (result.state) {
          if (result.recoveredFromBackup) {
            showToast(`The main accounts file was unreadable. Recovered from ${result.recoveredFromBackup}; the file will be repaired after initialization.`, true);
          } else {
            lastSavedState = JSON.stringify(result.state);
          }
          return result.state;
        }
        if (window.confirm("No desktop accounts file exists yet. Import a JSON backup now?")) {
          const imported = await window.accountsStorage.importBackup();
          if (imported) return imported;
          showToast("No backup was selected. The dashboard will start empty; you can import a backup later from Settings.", true);
        }
        return structuredClone(initialState);
      }
      function updateSaveIndicator() {
        const indicator = document.getElementById("saveIndicator");
        const text = document.getElementById("saveText");
        document.getElementById("storageNote").textContent = isBrowserTest
          ? "Testing data is saved in this browser only."
          : "Your records are saved locally in Documents\\Locum.";
        indicator.classList.toggle("error", Boolean(saveFailure));
        text.textContent = saveFailure ? "Save or backup failed" : isSaving ? "Saving data and backup…" : isBrowserTest ? "Saved in this browser · testing only" : "Saved to local files";
        indicator.title = saveFailure || (isBrowserTest
          ? "Testing data is saved only in this browser and does not have automatic recovery backups."
          : "Each saved change is written to the local accounts file and a separate recovery copy.");
      }
      async function saveData() {
        if (storageLoadFailed) {
          showToast("The local accounts file could not be loaded. Import a valid JSON backup from Settings before saving.", true);
          return false;
        }
        const serialized = JSON.stringify(state);
        if (serialized === lastSavedState) return true;
        isSaving = true;
        updateSaveIndicator();
        try {
          if (isBrowserTest) {
            localStorage.setItem(BROWSER_STATE_KEY, serialized);
            desktopStorageInfo = { dataDirectory: "This browser only · testing data", backupCount: 0 };
          } else {
            const result = await window.accountsStorage.save(JSON.parse(serialized));
            desktopStorageInfo = result.info;
          }
          lastSavedState = serialized;
          saveFailure = "";
          isSaving = false;
          updateSaveIndicator();
          return true;
        } catch (error) {
          saveFailure = isBrowserTest
            ? `Could not save browser testing data: ${error.message}`
            : `Could not save both the accounts file and recovery copy: ${error.message}`;
          isSaving = false;
          updateSaveIndicator();
          showToast(saveFailure + " The change remains unsaved.", true);
          return false;
        }
      }
      function showToast(message, bad = false) {
        const toast = document.getElementById("toast");
        toast.textContent = message;
        toast.classList.toggle("bad", bad);
        toast.classList.add("show");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove("show"), 3500);
      }
      function updateCompanyBranding() {
        const name = String(state.settings.companyName || "").trim();
        const number = String(state.settings.companyNumber || "").trim();
        document.getElementById("companyNameDisplay").textContent = name ? `${name} Accounts` : "Accounts dashboard";
        const numberElement = document.getElementById("companyNumberDisplay");
        numberElement.textContent = number;
        numberElement.hidden = !number;
      }
      function navTo(view) {
        currentView = view;
        document.querySelectorAll(".nav-button").forEach(button => button.classList.toggle("active", button.dataset.view === view));
        render();
      }
      function render() {
        updateCompanyBranding();
        const host = document.getElementById("mainContent");
        if (currentView === "overview") host.innerHTML = renderOverview();
        else if (currentView === "settings") host.innerHTML = renderSettings();
        else if (currentView === "clients") host.innerHTML = renderClientSummary();
        else host.innerHTML = renderRegister(currentView);
        bindViewEvents();
        updateSaveIndicator();
      }
      function pageHead(title, description, actions = "") {
        return `<div class="page-head"><div><h1>${title}</h1><p class="page-description">${description}</p></div><div class="head-actions">${actions}</div></div>`;
      }
      function yearPicker() {
        const currentStartYear = Number(currentAccountingYear().slice(0, 4));
        const selectedStartYear = Number(currentYear.slice(0, 4));
        const years = new Set(Array.from({ length: 5 }, (_, index) => currentStartYear - 2 + index));
        years.add(selectedStartYear);
        return `<select class="select period-select" id="yearSelect" aria-label="Accounting year">
          ${[...years].sort((a, b) => a - b).map(startYear => {
            const year = accountingYearLabel(startYear);
            return `<option value="${year}" ${currentYear === year ? "selected" : ""}>${year}</option>`;
          }).join("")}
        </select>`;
      }
      function metric(label, value, foot, attention = false) {
        return `<div class="card metric"><div class="metric-label">${label}</div><div class="metric-value">${value}</div><div class="metric-foot ${attention ? "attention" : ""}">${foot}</div></div>`;
      }
      function renderOverview() {
        const income = recordsForPeriod("income");
        const expenses = recordsForPeriod("expenses");
        const salary = recordsForPeriod("salary");
        const dividends = recordsForPeriod("dividends");
        const pension = recordsForPeriod("pension");
        const taxRecords = state.taxes;
        const unpaidTax = taxRecords.filter(item => !item.datePaid);
        const previousStartYear = Number(currentYear.slice(0, 4)) - 1;
        const previousYear = accountingYearLabel(previousStartYear);
        const previousIncome = state.income.filter(item => withinYear(item.date, previousYear));
        const workDone = income.filter(item => !isFutureWork(item));
        const backlog = income.filter(isFutureWork);
        const completedIncome = workDone.reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const backlogTotal = backlog.reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const received = workDone.filter(item => item.paid).reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const awaitingPayment = workDone.filter(item => !item.paid);
        const outstanding = awaitingPayment.reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const spent = expenses.reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const recordedTaxForYear = taxRecords.filter(item => withinYear(item.date, currentYear)).reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const afterExpensesAndTaxes = completedIncome - spent - recordedTaxForYear;
        const salaryTotal = salary.reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const draw = dividends.reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const pensionTotal = pension.reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const calendarMileage = state.income.filter(item => item.date?.startsWith(String(new Date().getFullYear())) && !isFutureWork(item)).reduce((sum, item) => sum + (Number(item.mileage) || 0), 0);
        const taxYear = taxYearForAccountingYear(currentYear);
        const supportsTaxCalculations = canCalculateTaxEstimates();
        const hasTaxEstimate = supportsTaxCalculations && Boolean(TAX_YEARS[taxYear]);
        const currentTaxEstimate = hasTaxEstimate ? estimatePersonalTax(taxYear) : null;
        const currentCompanyTaxEstimate = hasTaxEstimate ? estimateCompanyTax(currentYear, taxYear) : null;
        const pending = awaitingPayment.slice().sort((a, b) => a.date.localeCompare(b.date));
        const upcoming = backlog.slice().sort((a, b) => a.date.localeCompare(b.date));
        const months = [];
        const startYear = Number(currentYear.slice(0, 4));
        const startMonth = Number(state.settings.accountingYearStartMonth) - 1;
        for (let i = 0; i < 12; i++) {
          const d = new Date(startYear, startMonth + i, 1);
          const month = String(d.getMonth() + 1).padStart(2, "0");
          const key = `${d.getFullYear()}-${month}`;
          const monthIncome = income.filter(item => item.date.startsWith(key));
          const amount = monthIncome.filter(item => !isFutureWork(item)).reduce((sum, item) => sum + Number(item.amount || 0), 0);
          const booked = monthIncome.filter(isFutureWork).reduce((sum, item) => sum + Number(item.amount || 0), 0);
          const previousKey = `${d.getFullYear() - 1}-${month}`;
          const previous = previousIncome.filter(item => item.date.startsWith(previousKey)).reduce((sum, item) => sum + Number(item.amount || 0), 0);
          months.push({ label: d.toLocaleDateString("en-GB", { month: "short" }), amount, booked, previous, key });
        }
        const maxMonth = Math.max(1, ...months.flatMap(item => [item.amount, item.booked, item.previous]));
        const chart = months.map(item => `<div class="chart-column"><div class="chart-amount">${item.amount || item.booked ? compactMoney(item.amount + item.booked) : ""}</div><div class="chart-track"><div class="chart-bars"><div class="chart-bar ${item.key === monthKey(new Date()) ? "current" : ""}" title="Work done: ${overviewMoney(item.amount)}" style="height:${Math.max(item.amount ? 4 : 0, item.amount / maxMonth * 100)}%"></div>${item.booked ? `<div class="chart-bar backlog" title="Future work: ${overviewMoney(item.booked)}" style="height:${Math.max(4, item.booked / maxMonth * 100)}%"></div>` : ""}${item.previous ? `<div class="chart-bar previous" title="${previousYear.replace("-", "–")}: ${overviewMoney(item.previous)}" style="height:${Math.max(4, item.previous / maxMonth * 100)}%"></div>` : ""}</div></div><div class="chart-label">${item.label}</div></div>`).join("");
        return `${pageHead("Overview", "", yearPicker())}
          ${saveFailure ? `<div class="notice" style="margin-bottom:14px">${esc(saveFailure)} Your latest changes may not be stored in this browser.</div>` : ""}
          <div class="cards">
            ${metric("Work completed", overviewMoney(completedIncome), `${workDone.length} entries · ${currentYear}`)}
            ${metric("Received", overviewMoney(received), `${workDone.filter(item => item.paid).length} completed entries paid`)}
            ${metric("Awaiting payment", overviewMoney(outstanding), `${pending.length} completed entries unpaid`, outstanding > 0)}
            ${metric("Future work", overviewMoney(backlogTotal), `${upcoming.length} upcoming diary entries`)}
            ${metric("Expenses logged", overviewMoney(spent), `${expenses.length} entries this accounting year`)}
            ${metric("Salary paid", overviewMoney(salaryTotal), `${salary.length} entries`)}
            ${metric("Dividends recorded", overviewMoney(draw), `${dividends.length} entries`)}
            ${metric("Pension contributions", overviewMoney(pensionTotal), `${pension.length} entries`)}
            ${metric("Income after expenses & recorded taxes", overviewMoney(afterExpensesAndTaxes), currentYear)}
            ${metric("Mileage this calendar year", `${calendarMileage.toLocaleString("en-GB", { maximumFractionDigits: 1 })} mi`, `${new Date().getFullYear()} · return journeys`, false)}
          </div>
          <div class="overview-grid">
            <section class="card panel"><div class="panel-head"><div><div class="panel-title">Work by month</div><div class="panel-caption">Completed work and future bookings by work date</div></div><button class="text-link" data-go="income">View income →</button></div><div style="display:flex;flex-wrap:wrap;gap:13px;margin:-8px 0 7px;color:var(--muted);font-size:9px"><span><i style="display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--green);margin-right:5px"></i>Work completed</span><span><i style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#e9a66e;margin-right:5px"></i>Future backlog</span>${previousIncome.length ? `<span><i style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#dce9df;margin-right:5px"></i>${previousYear.replace("-", "–")}</span>` : ""}</div><div class="chart">${chart}</div></section>
          </div>
          <div class="under-grid">
            <section class="card panel"><div class="panel-head"><div><div class="panel-title">Payment follow-up</div><div class="panel-caption">Completed work that is still unpaid</div></div><button class="text-link" data-go="income">All income →</button></div>
              ${pending.length ? `<div class="list">${pending.slice(0, 5).map(item => `<div class="list-row"><div><div class="list-title">${clientChip(item.client)}</div><div class="list-sub">${displayWorkDate(item)}<span>${item.invoice ? `Invoice ${esc(item.invoice)}` : "No invoice number"}</span></div></div><div class="list-value">${overviewMoney(item.amount)}<div style="margin-top:5px"><span class="pill ${isLate(item) ? "late" : "open"}">${isLate(item) ? "Follow up" : "Unpaid"}</span></div></div></div>`).join("")}</div>` : `<div class="empty">No completed work is awaiting payment for this accounting year.</div>`}
            </section>
            <section class="card panel"><div class="panel-head"><div><div class="panel-title">Upcoming diary</div><div class="panel-caption">Future work is backlog, not awaiting payment</div></div><button class="text-link" data-go="income">All income →</button></div>
              ${upcoming.length ? `<div class="list">${upcoming.slice(0, 5).map(item => `<div class="list-row"><div><div class="list-title">${clientChip(item.client)}</div><div class="list-sub">${displayWorkDate(item, true)}<span>${item.invoice ? `Invoice ${esc(item.invoice)}` : "No invoice number"}</span></div></div><div class="list-value">${overviewMoney(item.amount)}<div style="margin-top:5px"><span class="pill future">Backlog</span></div></div></div>`).join("")}</div>` : `<div class="empty">No upcoming work recorded for this accounting year.</div>`}
            </section>
            <section class="card panel"><div class="panel-head"><div><div class="panel-title">Tax deadlines</div><div class="panel-caption">Manual tracker · confirm dates and amounts with HMRC or your accountant</div></div><button class="text-link" data-go="tax">Tax workspace →</button></div>
              ${unpaidTax.length ? `<div class="list">${unpaidTax.slice().sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5).map(item => { const status = taxStatus(item); return `<div class="list-row"><div><div class="list-title">${esc(item.taxType || "Other tax")}</div><div class="list-sub">${esc(item.period || "No period")} · Due ${dateText(item.date)}</div></div><div class="list-value">${overviewMoney(item.amount)}<div style="margin-top:5px"><span class="pill ${status.className}">${status.label}</span></div></div></div>`; }).join("")}</div>` : `<div class="empty">No unpaid tax deadlines entered for this accounting year.</div>`}
              <button class="button small" data-add="tax">＋ Add tax item</button>
            </section>
            <section class="card panel"><div class="panel-head"><div><div class="panel-title">${supportsTaxCalculations ? `Tax estimates · ${taxYear}` : "Tax calculations unavailable"}</div><div class="panel-caption">${supportsTaxCalculations ? "Provisional; see Tax workspace for assumptions" : "Manual tax tracking remains available"}</div></div><button class="text-link" data-go="tax">Details →</button></div>
              ${!supportsTaxCalculations ? `<div class="notice neutral">${esc(taxCalculationNotice())} Manual tax tracking and all other features continue to work.</div>` : hasTaxEstimate ? `<div class="list-row"><div><div class="list-title">Personal income tax</div><div class="list-sub">Includes salary, personal pension input and recorded dividends</div></div><div class="list-value">${overviewMoney(currentTaxEstimate.totalTax)}</div></div>
              <div class="list-row"><div><div class="list-title">PAYE on salary</div><div class="list-sub">Employee NI: ${overviewMoney(currentTaxEstimate.employeeNi)}</div></div><div class="list-value">${overviewMoney(currentTaxEstimate.payeTax)}</div></div>
              <div class="list-row"><div><div class="list-title">Corporation Tax, year to date</div><div class="list-sub">Expense deductibility may change this</div></div><div class="list-value">${currentCompanyTaxEstimate.reviewed ? `${overviewMoney(currentCompanyTaxEstimate.lowTax)}–${overviewMoney(currentCompanyTaxEstimate.highTax)}` : overviewMoney(currentCompanyTaxEstimate.highTax)}</div></div>` : `<div class="empty">Estimates are not available for ${currentYear}. Open the Tax workspace for details.</div>`}
            </section>
          </div>`;
      }
      function monthKey(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`; }
      function overviewMoney(value) { return new Intl.NumberFormat("en-GB", { style: "currency", currency: state.settings.currency, maximumFractionDigits: 0 }).format(Number(value) || 0); }
      function localDate(date = new Date()) {
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      }
      function daysUntil(value) {
        if (!value) return Number.POSITIVE_INFINITY;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const due = new Date(value + "T00:00:00");
        return Number.isNaN(due.getTime()) ? Number.POSITIVE_INFINITY : Math.ceil((due - today) / 86400000);
      }
      function taxStatus(item) {
        if (item.datePaid) return { label: "Paid", className: "paid" };
        const days = daysUntil(item.date);
        if (days < 0) return { label: "Overdue", className: "late" };
        if (days <= 30) return { label: "Due soon", className: "open" };
        return { label: "Upcoming", className: "future" };
      }
      function compactMoney(value) {
        return new Intl.NumberFormat("en-GB", {
          style: "currency",
          currency: state.settings.currency,
          notation: "compact",
          maximumFractionDigits: value >= 10000 ? 0 : 1
        }).format(Number(value) || 0);
      }
      function isLate(item) {
        if (item.paid || !item.sent) return false;
        const sent = new Date(item.sent + "T12:00:00");
        return (Date.now() - sent.getTime()) / 86400000 > 30;
      }
      function isFutureWork(item) {
        if (!item.date) return false;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const workDate = new Date(item.date + "T00:00:00");
        return !Number.isNaN(workDate.getTime()) && workDate > today;
      }
      function displayWorkDate(item, includeWeekday = false) {
        const date = includeWeekday && item.date
          ? new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" }).format(new Date(item.date + "T12:00:00"))
          : dateText(item.date);
        return `<span class="work-date"><span class="${isFutureWork(item) ? "future-date" : ""}">${date}</span>${isFutureWork(item) ? `<span class="pill future">Upcoming</span>` : ""}</span>`;
      }
      function clientKey(client) {
        return String(client || "").split(",")[0].trim().toLocaleLowerCase("en-GB");
      }
      function clientRouteKey(client) {
        return String(client || "").trim().toLocaleLowerCase("en-GB");
      }
      function clientRoute(client) {
        return state.settings.clientRoutes?.[clientRouteKey(client)] || null;
      }
      function applyClientRoute(client, fields) {
        const route = clientRoute(client);
        if (!route) return false;
        fields.workplaceAddress.value = route.workplaceAddress || "";
        fields.oneWayMiles.value = route.oneWayMiles || "";
        return true;
      }
      function previousClientEntry(client, workDate, predicate = () => true) {
        const key = clientRouteKey(client);
        return state.income
          .filter(entry => clientRouteKey(entry.client) === key && entry.date &&
            (workDate ? entry.date <= workDate : !isFutureWork(entry)) && predicate(entry))
          .sort((a, b) => b.date.localeCompare(a.date))[0];
      }
      function fillClientAmount(client, workDate) {
        const amountInput = document.getElementById("field-amount");
        if (!amountInput) return;
        if (!client) {
          amountInput.value = "";
          return;
        }
        const selectedDate = workDate ? new Date(`${workDate}T12:00:00`) : null;
        const hasValidDate = selectedDate && !Number.isNaN(selectedDate.getTime());
        const hasValidAmount = entry => Number.isFinite(Number(entry.amount)) && String(entry.amount).trim() !== "";
        const previous = hasValidDate
          ? previousClientEntry(client, workDate, entry => {
            const date = new Date(`${entry.date}T12:00:00`);
            return !Number.isNaN(date.getTime()) && date.getDay() === selectedDate.getDay() && hasValidAmount(entry);
          }) || previousClientEntry(client, workDate, hasValidAmount)
          : previousClientEntry(client, workDate, hasValidAmount);
        amountInput.value = previous ? previous.amount : "";
      }
      function fillClientEntry(client, workDate) {
        const workplaceAddress = document.getElementById("field-workplaceAddress");
        const oneWayMiles = document.getElementById("field-oneWayMiles");
        if (workplaceAddress && oneWayMiles) {
          const previousRoute = previousClientEntry(client, workDate, entry =>
            Boolean(entry.workplaceAddress) && (Number(entry.oneWayMiles) > 0 || Number(entry.mileage) > 0)
          );
          if (previousRoute) {
            workplaceAddress.value = previousRoute.workplaceAddress;
            oneWayMiles.value = Number(previousRoute.oneWayMiles) > 0
              ? previousRoute.oneWayMiles
              : Number(previousRoute.mileage) / 2;
          } else if (!applyClientRoute(client, { workplaceAddress, oneWayMiles })) {
            workplaceAddress.value = "";
            oneWayMiles.value = "";
          }
        }
        fillClientAmount(client, workDate);
      }
      function clientColorClass(client) {
        const key = clientKey(client);
        if (!key) return "client-color-0";
        const keys = [...new Set(state.income.map(item => clientKey(item.client)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en-GB"));
        const index = keys.indexOf(key);
        return `client-color-${(index < 0 ? 0 : index) % 12}`;
      }
      function clientChip(client) {
        return `<span class="client-chip ${clientColorClass(client)}">${esc(client || "Client not entered")}</span>`;
      }
      const registerInfo = {
        income: { title: "Income & invoices", description: "Use this page as a work diary to record upcoming bookings and completed work, then track invoice dates and payments received.", button: "Add work entry", columns: ["Date worked", "Client / location", "Return miles", "Invoice #", "Amount", "Sent", "Paid", "Status"], fields: [
          { key: "date", label: "Date worked", type: "date", required: true },
          { key: "client", label: "Client / location", required: true },
          { key: "invoice", label: "Invoice number" },
          { key: "amount", label: "Amount", currency: true, type: "number", required: true, min: "0", step: "0.01" },
          { key: "sent", label: "Invoice sent", type: "date" },
          { key: "paid", label: "Date paid", type: "date" },
          { key: "workplaceAddress", label: "Place of work address", mapSearch: true },
          { key: "oneWayMiles", label: "One-way driving distance (miles)", type: "number", min: "0", step: "0.1" },
          { key: "notes", label: "Notes", type: "textarea", full: true }
        ] },
        expenses: { title: "Expenses", description: "Record company outgoings and flag tax deductibility for review.", button: "Add expense", columns: ["Date", "Description", "Category", "Amount", "Tax treatment", "Notes"], fields: [
          { key: "date", label: "Date", type: "date", required: true },
          { key: "description", label: "Description", required: true },
          { key: "category", label: "Category", type: "select", options: ["Accountant fees", "Professional fees", "Travel", "Equipment", "Insurance", "Office & software", "Training", "Bank charges", "Other"] },
          { key: "amount", label: "Amount", currency: true, type: "number", required: true, min: "0", step: "0.01" },
          { key: "taxTreatment", label: "Tax treatment", type: "select", options: ["Allowable", "Needs review", "Disallowable"] },
          { key: "notes", label: "Business purpose / receipt note", type: "textarea", full: true }
        ] },
        salary: { title: "Salary", description: "Maintain a simple record of salary paid.", button: "Add salary", columns: ["Date", "Amount", "Notes"], fields: [
          { key: "date", label: "Date paid", type: "date", required: true },
          { key: "amount", label: "Amount", currency: true, type: "number", required: true, min: "0", step: "0.01" },
          { key: "notes", label: "Notes", type: "textarea", full: true }
        ] },
        dividends: { title: "Dividends", description: "Maintain a simple record of dividends paid to shareholders.", button: "Add dividend", columns: ["Date", "Amount", "Notes"], fields: [
          { key: "date", label: "Date paid", type: "date", required: true },
          { key: "amount", label: "Amount", currency: true, type: "number", required: true, min: "-100000000", step: "0.01" },
          { key: "notes", label: "Notes", type: "textarea", full: true }
        ] },
        pension: { title: "Pension", description: "Keep a record of pension contributions made by the company.", button: "Add contribution", columns: ["Date", "Amount", "Notes"], fields: [
          { key: "date", label: "Date paid", type: "date", required: true },
          { key: "amount", label: "Amount", currency: true, type: "number", required: true, min: "0", step: "0.01" },
          { key: "notes", label: "Notes", type: "textarea", full: true }
        ] },
        tax: { title: "Tax", description: "Track confirmed tax amounts and deadlines; estimates are currently for Scottish businesses only.", button: "Add tax item", columns: ["Tax", "Period", "Due date", "Amount", "Paid", "Status"], fields: [
          { key: "taxType", label: "Tax type", type: "select", required: true, options: ["Corporation Tax", "PAYE / National Insurance", "Self Assessment", "Other tax"] },
          { key: "period", label: "Tax period" },
          { key: "date", label: "Payment due date", type: "date", required: true },
          { key: "amount", label: "Amount due", currency: true, type: "number", required: true, min: "0", step: "0.01" },
          { key: "datePaid", label: "Date paid", type: "date" },
          { key: "notes", label: "Reference / notes", type: "textarea", full: true }
        ] }
      };
      function renderRegister(key) {
        const info = registerInfo[key];
        const periodRows = recordsForPeriod(key);
        const total = periodRows.reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const rows = periodRows.filter(item => !searchTerm || Object.values(item).some(value => String(value ?? "").toLowerCase().includes(searchTerm.toLowerCase())))
          .filter(item => key !== "income" || !invoiceNumberFilter || String(item.invoice || "").toLowerCase().includes(invoiceNumberFilter.toLowerCase()))
          .filter(item => key !== "income" || incomeFilter === "all" || (incomeFilter === "open" ? !item.paid : Boolean(item.paid)))
          .slice().sort((a, b) => b.date.localeCompare(a.date));
        const actions = `${key === "tax" ? yearPicker() : ""}<button class="button primary" data-add="${key}">＋ ${info.button}</button>`;
        let tableRows = "";
        if (key === "income") tableRows = rows.map(item => `<tr class="${isFutureWork(item) ? "future-row" : ""}">
          <td>${displayWorkDate(item)}</td><td>${clientChip(item.client)}</td><td>${Number(item.mileage) > 0 ? `${Number(item.mileage).toLocaleString("en-GB", { maximumFractionDigits: 1 })} mi` : "—"}</td><td>${item.invoice ? esc(item.invoice) : "—"}</td><td class="amount">${money(item.amount)}</td><td>${dateText(item.sent)}</td><td>${dateText(item.paid)}</td>
          <td><span class="pill ${item.paid ? "paid" : isLate(item) ? "late" : "open"}">${item.paid ? "Paid" : isLate(item) ? "Follow up" : "Unpaid"}</span></td>
          <td><div class="row-actions"><button class="icon-button" data-edit="${key}" data-id="${item.id}">Edit</button><button class="icon-button danger" data-delete="${key}" data-id="${item.id}">Delete</button></div></td></tr>`).join("");
        else if (key === "tax") tableRows = rows.map(item => `<tr><td>${esc(item.taxType || "Other tax")}</td><td>${esc(item.period || "—")}</td><td>${dateText(item.date)}</td><td class="amount">${money(item.amount)}</td><td>${dateText(item.datePaid)}</td><td><span class="pill ${taxStatus(item).className}">${taxStatus(item).label}</span></td><td><div class="row-actions"><button class="icon-button" data-edit="${key}" data-id="${item.id}">Edit</button><button class="icon-button danger" data-delete="${key}" data-id="${item.id}">Delete</button></div></td></tr>`).join("");
        else if (key === "expenses") tableRows = rows.map(item => `<tr><td>${dateText(item.date)}</td><td>${esc(item.description)}</td><td>${esc(item.category || "—")}</td><td class="amount">${money(item.amount)}</td><td>${esc(item.taxTreatment || "Needs review")}</td><td>${esc(item.notes || "—")}</td><td><div class="row-actions"><button class="icon-button" data-edit="${key}" data-id="${item.id}">Edit</button><button class="icon-button danger" data-delete="${key}" data-id="${item.id}">Delete</button></div></td></tr>`).join("");
        else tableRows = rows.map(item => `<tr><td>${dateText(item.date)}</td><td class="amount">${money(item.amount)}</td><td>${esc(item.notes || "—")}</td><td><div class="row-actions"><button class="icon-button" data-edit="${key}" data-id="${item.id}">Edit</button><button class="icon-button danger" data-delete="${key}" data-id="${item.id}">Delete</button></div></td></tr>`).join("");
        const headers = [...info.columns, ""];
        const cols = headers.map(item => `<th>${item}</th>`).join("");
        const colspan = headers.length;
        return `${pageHead(info.title, info.description, actions)}
          ${key === "tax" ? renderTaxEstimates() : ""}
          <section class="card panel">
            ${key === "tax" ? `<div class="tax-register-help"><h2>Confirmed tax bills and payments</h2><p class="setting-intro">Enter amounts and dates from an HMRC notice or your accountant. These are actual bills you have confirmed—not the estimates above. Estimates are never added here automatically.</p></div>` : ""}
            <div class="panel-head"><div><div class="panel-title">${key === "income" ? "Work and payment register" : key === "tax" ? "Tax register" : `${info.title} register`}</div><div class="panel-caption">${periodRows.length} entries · ${money(total)} for ${currentYear}${key === "tax" ? " · recorded bills and payments" : ""}</div></div>${key === "tax" ? "" : yearPicker()}</div>
            <div class="table-tools"><input class="search" id="searchInput" type="search" placeholder="Search entries…" value="${esc(searchTerm)}" aria-label="Search entries">
              <div class="tool-filters">${key === "income" ? `<input class="search" id="invoiceFilterInput" type="search" placeholder="Invoice number…" value="${esc(invoiceNumberFilter)}" aria-label="Filter by invoice number"><select class="select" id="incomeFilter" aria-label="Payment status"><option value="all" ${incomeFilter === "all" ? "selected" : ""}>All payments</option><option value="open" ${incomeFilter === "open" ? "selected" : ""}>Unpaid</option><option value="paid" ${incomeFilter === "paid" ? "selected" : ""}>Paid</option></select>` : ""}
             </div></div>
            <div class="table-wrap"><table><thead><tr>${cols}</tr></thead><tbody>${tableRows || `<tr><td class="empty" colspan="${colspan}">No entries match. Add an entry to get started.</td></tr>`}</tbody></table></div>
          </section><p class="footer-note">${isBrowserTest ? "Testing changes are saved in this browser only and do not create automatic recovery copies." : "Changes are saved to the local accounts file with a full recovery copy after every edit."}</p>`;
      }
      function renderClientSummary() {
        const work = recordsForPeriod("income").filter(item => !isFutureWork(item));
        const clients = new Map();
        for (const item of work) {
          const name = String(item.client || "").split(",")[0].trim() || "Client not entered";
          const key = name.toLocaleLowerCase("en-GB");
          const summary = clients.get(key) || { name, days: 0, mileage: 0 };
          summary.days++;
          summary.mileage += Number(item.mileage) || 0;
          clients.set(key, summary);
        }
        const sorted = [...clients.values()].sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, "en-GB"));
        const totalMileage = work.reduce((sum, item) => sum + (Number(item.mileage) || 0), 0);
        const rows = sorted.map(client => `<tr><td>${clientChip(client.name)}</td><td class="amount">${client.days}</td><td>${client.days === 1 ? "day" : "days"}</td><td>${client.mileage ? `${client.mileage.toLocaleString("en-GB", { maximumFractionDigits: 1 })} mi` : "—"}</td></tr>`).join("");
        return `${pageHead("Client summary", "Days worked and return mileage by client, sorted by days worked.", yearPicker())}
          <div class="cards">
            ${metric("Total client days", work.length.toLocaleString("en-GB"), `All work entries · ${currentYear}`)}
            ${metric("Total mileage", `${totalMileage.toLocaleString("en-GB", { maximumFractionDigits: 1 })} mi`, `Return journeys · ${currentYear}`)}
            ${metric("Clients", sorted.length.toLocaleString("en-GB"), `Worked with in ${currentYear}`)}
          </div>
          <section class="card panel" style="margin-top:15px">
            <div class="panel-head"><div><div class="panel-title">Days worked by client</div><div class="panel-caption">${sorted.length} clients · business year ${currentYear} (${dateText(yearBounds()[0])} to ${dateText(yearBounds()[1])})</div></div></div>
            <div class="table-wrap"><table><thead><tr><th>Client</th><th>Days</th><th>Unit</th><th>Return mileage</th></tr></thead><tbody>${rows || `<tr><td class="empty" colspan="4">No work entries recorded for business year ${currentYear}.</td></tr>`}</tbody></table></div>
          </section>`;
      }
      function renderSettings() {
        const monthOptions = Array.from({ length: 12 }, (_, index) => {
          const month = index + 1;
          const name = new Intl.DateTimeFormat("en-GB", { month: "long" }).format(new Date(2001, index, 1));
          return `<option value="${month}" ${Number(state.settings.accountingYearStartMonth) === month ? "selected" : ""}>${name}</option>`;
        }).join("");
        const currencyOptions = CURRENCY_CODES.map(currency => `<option value="${currency}" ${state.settings.currency === currency ? "selected" : ""}>${currency} (${currencySymbol(currency)})</option>`).join("");
        const countrySuggestions = COUNTRY_SUGGESTIONS.map(country => `<option value="${esc(country)}"></option>`).join("");
        const accountingPeriod = yearBounds();
        const latestBackup = desktopStorageInfo?.latestBackup;
        const latestText = isBrowserTest
          ? "Browser testing data has no automatic recovery copies."
          : latestBackup
          ? `Latest recovery copy: ${esc(latestBackup)} · ${desktopStorageInfo.backupCount} saved.`
          : "A recovery copy is created with each saved change.";
        return `${pageHead("Settings & backups", "Manage your company details and protect your records.")}
          <div class="notice neutral" style="margin-bottom:15px">Saved JSON backups preserve all account records and settings. ODS exports include one sheet per workspace, including Settings & backups, and exclude Overview and Tax.</div>
          <div class="settings-grid"><div>
            <section class="card setting-section"><h2>Company settings</h2><p class="setting-intro">Set your company details, country, currency and accounting period.</p>
              <div class="setting-row"><div><strong>Currency</strong><small>Used for amounts and exports. Changing currency does not convert existing values.</small></div><label class="field"><select class="select" id="currencyInput" aria-label="Currency">${currencyOptions}</select></label></div>
              <div class="setting-row"><div><strong>Country</strong><small>Tax calculations currently require Scotland and GBP.</small></div><label class="field"><input id="countryInput" type="text" list="countrySuggestions" value="${esc(state.settings.country)}" aria-label="Country" autocomplete="country-name"><datalist id="countrySuggestions">${countrySuggestions}</datalist></label></div>
              ${canCalculateTaxEstimates() ? "" : `<div class="notice neutral">${esc(taxCalculationNotice())} Manual tax tracking and all other features continue to work.</div>`}
              <div class="setting-row"><div><strong>Company name</strong></div><label class="field"><input id="companyNameInput" type="text" value="${esc(state.settings.companyName)}" aria-label="Company name"></label></div>
              <div class="setting-row"><div><strong>Company number</strong></div><label class="field"><input id="companyNumberInput" type="text" value="${esc(state.settings.companyNumber)}" aria-label="Company number"></label></div>
              <div class="setting-row"><div><strong>Accounting year starts</strong><small>${currentYear}: ${dateText(accountingPeriod[0])} to ${dateText(accountingPeriod[1])}</small></div><div style="display:flex;gap:8px;align-items:center"><select class="select" id="accountingStartMonth" aria-label="Accounting year start month">${monthOptions}</select><input id="accountingStartDay" type="number" min="1" max="${new Date(2001, Number(state.settings.accountingYearStartMonth), 0).getDate()}" value="${Number(state.settings.accountingYearStartDay)}" aria-label="Accounting year start day"></div></div>
              <div class="setting-row"><div><strong>Home address</strong><small>Used as the route origin when looking up work mileage.</small></div><label class="field"><input id="homeAddressInput" type="text" value="${esc(state.settings.homeAddress || "")}" aria-label="Home address" autocomplete="street-address"></label></div>
            </section>
            <section class="card setting-section"><h2>${isBrowserTest ? "Browser testing data" : "Automatic local file backup"}</h2><p class="setting-intro">${isBrowserTest ? "Testing changes are saved in this browser only. They are separate from the installed app and may be cleared by the browser." : "Every saved change is written to a local JSON file and a full timestamped recovery copy. The 20 newest automatic recovery copies are kept. This folder is inside Documents; if Documents is OneDrive-backed, OneDrive may sync the files."}</p>
              <div class="notice neutral">${isBrowserTest ? "Storage: this browser only · testing data" : `Data folder: ${esc(desktopStorageInfo?.dataDirectory || "Documents\\Locum")}`}<br>${latestText}</div>
              <div class="backup-buttons" style="margin-top:14px">${isBrowserTest ? `<button class="button" id="exportJsonBackup">⇩ Export JSON backup</button>` : `<button class="button" id="openDataFolder">Open data folder</button>`}<button class="button" id="retrySave" ${saveFailure && !storageLoadFailed ? "" : "hidden"}>Retry saving changes</button><button class="button" id="restoreBackup">⇧ Import / restore JSON backup</button><input class="file-input" id="restoreSettingsFile" type="file" accept=".json,application/json"></div>
            </section>
          </div><div>
            <section class="card setting-section"><h2>Export your records</h2>
              <button class="button primary" id="exportSettings">⇩ Export .ods spreadsheet</button>
            </section>
            <section class="card setting-section"><h2>Application version</h2><p class="setting-intro">${isBrowserTest ? "Testing" : "Installed"} version <strong>${APP_VERSION}</strong>. Releases use semantic versioning: patch updates increment the final number (for example 1.1.2), feature releases increment the middle number.</p></section>
            <section class="card setting-section"><h2>Important notes</h2>
              <div class="notice">${isBrowserTest ? "This browser testing mode is for trying the interface with synthetic or other non-sensitive data. Use the installed app for normal accounts work." : "On first launch, import an existing JSON backup if you have one. Otherwise, the installed app starts with an empty accounts file."}</div>
              <div class="notice neutral">${isBrowserTest ? "Browser testing data is not stored in Documents and has no automatic recovery copies." : "The live JSON file and automatic recovery copies are in the folder shown here. The 20 newest copies are retained, and older copies are deleted as new backups are created."}</div>
              <div class="notice neutral">Tax calculations currently require Scotland and GBP. For other countries or currencies, manual tax tracking remains available and all other features continue to work. Confirm estimates with HMRC or an accountant.</div>
            </section>
          </div></div>`;
      }
      function bindViewEvents() {
        document.querySelectorAll("[data-go]").forEach(button => button.addEventListener("click", () => navTo(button.dataset.go)));
        document.querySelectorAll("[data-add]").forEach(button => button.addEventListener("click", () => openEntry(button.dataset.add)));
        document.querySelectorAll("[data-edit]").forEach(button => button.addEventListener("click", () => openEntry(button.dataset.edit, button.dataset.id)));
        document.querySelectorAll("[data-delete]").forEach(button => button.addEventListener("click", () => deleteEntry(button.dataset.delete, button.dataset.id)));
        document.querySelectorAll("#yearSelect").forEach(select => select.addEventListener("change", event => { currentYear = event.target.value; render(); }));
        const search = document.getElementById("searchInput");
        if (search) search.addEventListener("input", event => {
          const start = event.target.selectionStart;
          searchTerm = event.target.value;
          render();
          const next = document.getElementById("searchInput");
          next.focus();
          next.setSelectionRange(start, start);
        });
        const filter = document.getElementById("incomeFilter");
        if (filter) filter.addEventListener("change", event => { incomeFilter = event.target.value; render(); });
        const invoiceFilter = document.getElementById("invoiceFilterInput");
        if (invoiceFilter) invoiceFilter.addEventListener("input", event => {
          const start = event.target.selectionStart;
          invoiceNumberFilter = event.target.value;
          render();
          const next = document.getElementById("invoiceFilterInput");
          next.focus();
          next.setSelectionRange(start, start);
        });
        document.querySelectorAll("[data-tax-input]").forEach(input => input.addEventListener("change", async event => {
          const field = event.target.dataset.taxInput;
          const year = event.target.dataset.taxYear;
          taxInput(year)[field] = Math.max(0, Number(event.target.value) || 0);
          const saved = await saveData();
          render();
          if (saved) showToast("Tax assumption saved.");
        }));
        const companyNameInput = document.getElementById("companyNameInput");
        if (companyNameInput) companyNameInput.addEventListener("change", async () => {
          state.settings.companyName = companyNameInput.value.trim();
          const saved = await saveData();
          render();
          if (saved) showToast("Company name saved.");
        });
        const companyNumberInput = document.getElementById("companyNumberInput");
        if (companyNumberInput) companyNumberInput.addEventListener("change", async () => {
          state.settings.companyNumber = companyNumberInput.value.trim();
          const saved = await saveData();
          render();
          if (saved) showToast("Company number saved.");
        });
        const currencyInput = document.getElementById("currencyInput");
        if (currencyInput) currencyInput.addEventListener("change", async () => {
          if (!CURRENCY_CODES.includes(currencyInput.value)) {
            showToast("Select a supported currency.", true);
            return;
          }
          state.settings.currency = currencyInput.value;
          const saved = await saveData();
          render();
          if (saved) showToast("Currency saved.");
        });
        const countryInput = document.getElementById("countryInput");
        if (countryInput) countryInput.addEventListener("change", async () => {
          const country = countryInput.value.trim();
          if (!country) {
            countryInput.value = state.settings.country;
            showToast("Enter a country.", true);
            return;
          }
          state.settings.country = country.toLocaleLowerCase("en-GB") === "scotland" ? "Scotland" : country;
          const saved = await saveData();
          render();
          if (saved) showToast("Country saved.");
        });
        const accountingStartMonth = document.getElementById("accountingStartMonth");
        const accountingStartDay = document.getElementById("accountingStartDay");
        if (accountingStartMonth && accountingStartDay) {
          const saveAccountingYearStart = async event => {
            const month = Number(accountingStartMonth.value);
            const maxDay = new Date(2001, month, 0).getDate();
            let day = Number(accountingStartDay.value);
            if (event.target === accountingStartMonth && day > maxDay) {
              day = maxDay;
              accountingStartDay.value = String(day);
            }
            accountingStartDay.max = String(maxDay);
            if (!Number.isInteger(day) || day < 1 || day > maxDay) {
              accountingStartDay.reportValidity();
              return;
            }
            state.settings.accountingYearStartMonth = month;
            state.settings.accountingYearStartDay = day;
            currentYear = currentAccountingYear();
            const saved = await saveData();
            render();
            if (saved) showToast("Accounting year start saved.");
          };
          accountingStartMonth.addEventListener("change", saveAccountingYearStart);
          accountingStartDay.addEventListener("change", saveAccountingYearStart);
        }
        const homeAddressInput = document.getElementById("homeAddressInput");
        if (homeAddressInput) homeAddressInput.addEventListener("change", async () => {
          state.settings.homeAddress = homeAddressInput.value.trim();
          const saved = await saveData();
          render();
          if (saved) showToast("Home address saved.");
        });
        const exportSettings = document.getElementById("exportSettings");
        if (exportSettings) exportSettings.addEventListener("click", exportWorkbook);
        const loadDemoDataButton = document.getElementById("loadDemoData");
        if (loadDemoDataButton && isBrowserTest) loadDemoDataButton.addEventListener("click", loadDemoData);
        const exportJsonBackup = document.getElementById("exportJsonBackup");
        if (exportJsonBackup) exportJsonBackup.addEventListener("click", exportJsonBackupFile);
        const restoreBackup = document.getElementById("restoreBackup");
        if (restoreBackup) restoreBackup.addEventListener("click", () => document.getElementById("restoreSettingsFile").click());
        const restoreInput = document.getElementById("restoreSettingsFile");
        if (restoreInput) restoreInput.addEventListener("change", event => restoreFromFile(event.target.files[0], restoreInput));
        const openDataFolder = document.getElementById("openDataFolder");
        if (openDataFolder && !isBrowserTest) openDataFolder.addEventListener("click", async () => {
          try {
            await window.accountsStorage.openFolder();
          } catch (error) {
            showToast(`Could not open the data folder: ${error.message}`, true);
          }
        });
        const retrySave = document.getElementById("retrySave");
        if (retrySave) retrySave.addEventListener("click", async () => {
          const saved = await saveData();
          if (saved) {
            render();
            showToast(isBrowserTest ? "Browser testing data is saved." : "The accounts file and recovery copy are saved.");
          }
        });
      }
      function openEntry(key, id = "") {
        editing = { key, id };
        const item = id ? state[dataKeyForView(key)].find(record => record.id === id) : {};
        const info = registerInfo[key];
        document.getElementById("modalTitle").textContent = `${id ? "Edit" : "Add"} ${key === "income" ? "work entry" : key === "expenses" ? "expense" : key === "salary" ? "salary payment" : key === "dividends" ? "dividend" : key === "tax" ? "tax item" : "pension contribution"}`;
        document.getElementById("formFields").innerHTML = info.fields.map(field => {
          const value = item?.[field.key] ?? "";
          const label = field.currency ? `${field.label} (${currencySymbol()})` : field.label;
          const common = `id="field-${field.key}" name="${field.key}" ${field.required ? "required" : ""} ${field.min ? `min="${field.min}"` : ""} ${field.step ? `step="${field.step}"` : ""}`;
          if (field.type === "textarea") return `<div class="field ${field.full ? "full" : ""}"><label for="field-${field.key}">${label}</label><textarea ${common}>${esc(value)}</textarea></div>`;
          if (field.type === "select") return `<div class="field"><label for="field-${field.key}">${label}</label><select ${common}>${field.options.map(option => `<option ${option === value ? "selected" : ""}>${esc(option)}</option>`).join("")}</select></div>`;
          if (key === "income" && field.key === "client") {
            const clients = [...new Set(state.income.map(entry => String(entry.client || "").trim()).filter(Boolean))]
              .sort((a, b) => a.localeCompare(b, "en-GB"));
            return `<div class="field full"><label for="existingClientSelect">${label}</label><select id="existingClientSelect" aria-label="Select an existing client"><option value="">Select an existing client…</option>${clients.map(client => `<option value="${esc(client)}" ${client === value ? "selected" : ""}>${esc(client)}</option>`).join("")}</select><small class="field-hint">Or enter a new client / location</small><input ${common} type="text" placeholder="New client / location" value="${esc(value)}"></div>`;
          }
          const travelField = key === "income" && ["workplaceAddress", "oneWayMiles"].includes(field.key);
          const hint = field.mapSearch
            ? `<small class="field-hint">Use Google Maps to check the driving route.</small><button class="button small" type="button" id="openDrivingRoute">Open driving route in Google Maps</button>`
            : field.key === "oneWayMiles" ? `<small class="field-hint">Enter one-way miles; the return total is calculated automatically.</small>` : "";
          return `<div class="field ${field.full ? "full" : ""} ${travelField ? "travel-field" : ""}"><label for="field-${field.key}">${label}</label><input ${common} type="${field.type || "text"}" value="${esc(field.key === "oneWayMiles" ? (item?.oneWayMiles ?? (Number(item?.mileage) ? Number(item.mileage) / 2 : "")) : value)}">${hint}</div>`;
        }).join("");
        const routeButton = document.getElementById("openDrivingRoute");
        const clientInput = document.getElementById("field-client");
        const existingClientSelect = document.getElementById("existingClientSelect");
        if (key === "income" && clientInput && !id) {
          const refreshClientDetails = () => {
            fillClientEntry(clientInput.value, document.getElementById("field-date").value);
            if (existingClientSelect.value !== clientInput.value) existingClientSelect.value = "";
          };
          existingClientSelect.addEventListener("change", () => {
            if (existingClientSelect.value) clientInput.value = existingClientSelect.value;
            refreshClientDetails();
          });
          clientInput.addEventListener("change", refreshClientDetails);
          document.getElementById("field-date").addEventListener("change", event => {
            fillClientAmount(clientInput.value, event.target.value);
          });
        }
        if (routeButton) routeButton.addEventListener("click", () => {
          const home = String(state.settings.homeAddress || "").trim();
          const destination = document.getElementById("field-workplaceAddress").value.trim();
          if (!home || !destination) {
            showToast("Enter and save your home address in Settings, and enter the place of work address.", true);
            return;
          }
          const url = new URL("https://www.google.com/maps/dir/");
          url.searchParams.set("api", "1");
          url.searchParams.set("origin", home);
          url.searchParams.set("destination", destination);
          url.searchParams.set("travelmode", "driving");
          window.open(url.toString(), "_blank");
        });
        document.getElementById("modalBackdrop").classList.add("open");
        document.getElementById("field-" + info.fields[0].key).focus();
      }
      function closeEntry() {
        document.getElementById("modalBackdrop").classList.remove("open");
        document.getElementById("entryForm").reset();
        editing = null;
      }
      async function saveEntry(event) {
        event.preventDefault();
        if (!editing) return;
        const form = event.currentTarget;
        if (!form.reportValidity()) return;
        const values = {};
        new FormData(form).forEach((value, key) => { values[key] = value; });
        if (Object.hasOwn(values, "amount")) values.amount = Number(values.amount);
        if (editing.key === "income") {
          values.oneWayMiles = Math.max(0, Number(values.oneWayMiles) || 0);
          values.mileage = Math.round(values.oneWayMiles * 2 * 10) / 10;
          const routeKey = clientRouteKey(values.client);
          const savedRoute = clientRoute(values.client);
          if (values.workplaceAddress.trim() && values.oneWayMiles > 0) {
            state.settings.clientRoutes[routeKey] = {
              workplaceAddress: values.workplaceAddress.trim(),
              oneWayMiles: values.oneWayMiles
            };
          } else if (savedRoute) {
            values.workplaceAddress = savedRoute.workplaceAddress;
            values.oneWayMiles = savedRoute.oneWayMiles;
            values.mileage = Math.round(savedRoute.oneWayMiles * 2 * 10) / 10;
          }
        }
        let existing;
        const dataKey = dataKeyForView(editing.key);
        if (editing.id) {
          existing = state[dataKey].find(record => record.id === editing.id);
          Object.assign(existing, values);
        } else {
          state[dataKey].push({ id: uid(), ...values });
        }
        if (editing.key === "income") {
          const invoiceKey = String(values.invoice || "").trim().toLocaleLowerCase("en-GB");
          if (invoiceKey && values.paid) {
            for (const entry of state.income) {
              if (String(entry.invoice || "").trim().toLocaleLowerCase("en-GB") === invoiceKey) {
                entry.paid = values.paid;
              }
            }
          }
          const routeKey = clientRouteKey(values.client);
          const savedRoute = state.settings.clientRoutes[routeKey];
          if (savedRoute) {
            for (const entry of state.income) {
              if (clientRouteKey(entry.client) !== routeKey) continue;
              entry.workplaceAddress = savedRoute.workplaceAddress;
              entry.oneWayMiles = savedRoute.oneWayMiles;
              entry.mileage = Math.round(savedRoute.oneWayMiles * 2 * 10) / 10;
            }
          }
        }
        const key = editing.key;
        closeEntry();
        const saved = await saveData();
        render();
        if (saved) showToast(`${key === "income" ? "Work entry" : key === "expenses" ? "Expense" : key === "salary" ? "Salary payment" : key === "dividends" ? "Dividend" : key === "tax" ? "Tax item" : "Pension contribution"} saved.`);
      }
      async function deleteEntry(key, id) {
        const dataKey = dataKeyForView(key);
        const item = state[dataKey].find(record => record.id === id);
        if (!item || !confirm("Delete this entry? This cannot be undone.")) return;
        state[dataKey] = state[dataKey].filter(record => record.id !== id);
        const saved = await saveData();
        render();
        if (saved) showToast("Entry deleted.");
      }
      async function replaceImportedData(candidate, confirmation, successMessage) {
        if (!validState(candidate)) throw new Error("This file is not a supported dashboard backup.");
        if (!confirm(confirmation)) return;
        if (!storageLoadFailed && !await saveData()) throw new Error("The current records could not be safely saved, so the restore was cancelled.");
        if (!Array.isArray(candidate.salary)) candidate.salary = [];
        if (!Array.isArray(candidate.taxes)) candidate.taxes = [];
        delete candidate.priorYear;
        delete candidate.settings.target;
        const currentState = state;
        const previousLoadFailure = storageLoadFailed;
        state = candidate;
        storageLoadFailed = false;
        lastSavedState = null;
        saveFailure = "";
        if (!await saveData()) {
          state = currentState;
          storageLoadFailed = previousLoadFailure;
          render();
          return;
        }
        render();
        showToast(successMessage);
      }
      async function loadDemoData() {
        try {
          const response = await fetch(new URL("demo-data.json", window.location.href));
          if (!response.ok) throw new Error(`Could not fetch demo data (${response.status} ${response.statusText}).`);
          const parsed = await response.json();
          await replaceImportedData(
            parsed.data || parsed,
            "Replace the current browser testing data with the demo data? Export a JSON copy first if you want to keep it.",
            "Demo data loaded."
          );
        } catch (error) {
          showToast(`Could not load demo data: ${error.message}. Make sure demo-data.json is available beside Locum.html.`, true);
        }
      }
      async function restoreFromFile(file, input) {
        if (!file) return;
        const reader = new FileReader();
        reader.onerror = () => showToast("Could not read the selected backup file.", true);
        reader.onload = async () => {
          try {
            const parsed = JSON.parse(String(reader.result));
            const candidate = parsed.data || parsed;
            const confirmation = isBrowserTest
              ? "Replace the current browser testing data with this backup? Export a JSON copy first if you want to keep the current test data."
              : "Replace the current desktop records with this backup? A recovery copy of your current data will be kept.";
            await replaceImportedData(candidate, confirmation, "Backup restored.");
          } catch (error) {
            showToast(error.message || "The backup file could not be restored.", true);
          } finally {
            input.value = "";
          }
        };
        reader.readAsText(file);
      }
      document.querySelectorAll(".nav-button").forEach(button => button.addEventListener("click", () => navTo(button.dataset.view)));
      document.getElementById("quickAddButton").addEventListener("click", () => openEntry(["expenses", "salary", "dividends", "pension", "tax"].includes(currentView) ? currentView : "income"));
      document.getElementById("modalClose").addEventListener("click", closeEntry);
      document.getElementById("cancelEntry").addEventListener("click", closeEntry);
      document.getElementById("modalBackdrop").addEventListener("click", event => { if (event.target.id === "modalBackdrop") closeEntry(); });
      document.getElementById("entryForm").addEventListener("submit", saveEntry);
      async function initialize() {
        document.getElementById("appVersion").textContent = `Version ${APP_VERSION}`;
        try {
          state = await loadData();
        } catch (error) {
          storageLoadFailed = true;
          saveFailure = isBrowserTest
            ? `Could not load browser testing data: ${error.message}`
            : `Could not load the local accounts file: ${error.message}`;
          state = structuredClone(initialState);
          updateSaveIndicator();
          showToast(saveFailure + " Existing files were left untouched.", true);
          render();
          return;
        }
        delete state.priorYear;
        delete state.settings.target;
        if (!Array.isArray(state.salary)) state.salary = [];
        if (typeof state.settings.companyName !== "string") state.settings.companyName = "";
        if (typeof state.settings.companyNumber !== "string") state.settings.companyNumber = state.settings.companyNumber == null ? "" : String(state.settings.companyNumber);
        const currency = String(state.settings.currency || "").toUpperCase();
        state.settings.currency = CURRENCY_CODES.includes(currency) ? currency : "GBP";
        const country = typeof state.settings.country === "string" ? state.settings.country.trim() : "";
        state.settings.country = !country || country.toLocaleLowerCase("en-GB") === "scotland" ? "Scotland" : country;
        const accountingYearStartMonth = Number(state.settings.accountingYearStartMonth);
        state.settings.accountingYearStartMonth = Number.isInteger(accountingYearStartMonth) && accountingYearStartMonth >= 1 && accountingYearStartMonth <= 12
          ? accountingYearStartMonth
          : 8;
        const accountingYearStartDay = Number(state.settings.accountingYearStartDay);
        const maxAccountingYearStartDay = new Date(2001, state.settings.accountingYearStartMonth, 0).getDate();
        state.settings.accountingYearStartDay = Number.isInteger(accountingYearStartDay) && accountingYearStartDay >= 1 && accountingYearStartDay <= maxAccountingYearStartDay
          ? accountingYearStartDay
          : 1;
        currentYear = currentAccountingYear();
        if (typeof state.settings.homeAddress !== "string") state.settings.homeAddress = "";
        if (!state.settings.clientRoutes || typeof state.settings.clientRoutes !== "object" || Array.isArray(state.settings.clientRoutes)) {
          state.settings.clientRoutes = {};
        }
        if (!Array.isArray(state.taxes)) state.taxes = [];
        for (const year of Object.keys(TAX_YEARS)) taxInput(year);
        let movedTaxExpenses = 0;
        if (state.hmrcExpenseMigrationVersion !== 1) {
          movedTaxExpenses = moveHmrcExpensesToTaxRegister();
          state.hmrcExpenseMigrationVersion = 1;
        }
        if (state.historicalExpenseTaxTreatmentVersion !== 1) {
          markHistoricalExpensesAllowable();
          state.historicalExpenseTaxTreatmentVersion = 1;
        }
        if (state.expenseCategoryMigrationVersion !== 1) {
          categorizeExistingExpenses();
          state.expenseCategoryMigrationVersion = 1;
        }
        if (state.expenseCategoryMigrationVersion < 2) {
          recategorizeAccountantExpenses();
          state.expenseCategoryMigrationVersion = 2;
        }
        const saved = await saveData();
        if (saved && movedTaxExpenses) showToast(`Moved ${movedTaxExpenses} HMRC tax entries from expenses to the Tax register.`);
        updateSaveIndicator();
        render();
      }
      initialize();
    })();
