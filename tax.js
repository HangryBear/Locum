"use strict";

(function (window) {
  const TAX_YEARS = {
    "2025-26": { start: "2025-04-06", end: "2026-04-05", allowance: 12570, bands: [15397, 27491, 43662, 75000, 125140], dividendRates: [0.0875, 0.3375, 0.3935], employeeNiUpper: 50270, employeeNiRate: 0.08, employerNiThreshold: 5000, employerNiRate: 0.15 },
    "2026-27": { start: "2026-04-06", end: "2027-04-05", allowance: 12570, bands: [16537, 29526, 43662, 75000, 125140], dividendRates: [0.1075, 0.3575, 0.3935], employeeNiUpper: 50270, employeeNiRate: 0.08, employerNiThreshold: 5000, employerNiRate: 0.15 }
  };

  function createTaxModule({
    getState,
    yearBounds,
    localDate,
    currencySymbol,
    money,
    dateText,
    currentAccountingYear,
    taxYearForAccountingYear,
    getCurrentYear,
    canCalculateTaxEstimates,
    taxCalculationNotice,
    esc
  }) {
    function taxInput(year) {
      const settings = getState().settings;
      if (!settings.taxInputs) settings.taxInputs = {};
      if (!settings.taxInputs[year]) settings.taxInputs[year] = { salary: 0, personalPension: 0 };
      return settings.taxInputs[year];
    }

    function isInTaxYear(date, year) {
      const tax = TAX_YEARS[year];
      return Boolean(date && tax && date >= tax.start && date <= tax.end);
    }

    function personalAllowance(income, standardAllowance) {
      return Math.max(0, standardAllowance - Math.max(0, income - 100000) / 2);
    }

    function scottishIncomeTax(income, year, allowanceIncome = income) {
      const tax = TAX_YEARS[year];
      const allowance = personalAllowance(allowanceIncome, tax.allowance);
      let taxable = Math.max(0, income - allowance);
      let previousLimit = allowance;
      let amount = 0;
      for (let index = 0; index < tax.bands.length; index++) {
        const width = tax.bands[index] - previousLimit;
        const slice = Math.min(taxable, width);
        amount += slice * [0.19, 0.20, 0.21, 0.42, 0.45][index];
        taxable -= slice;
        previousLimit = tax.bands[index];
        if (!taxable) return amount;
      }
      return amount + taxable * 0.48;
    }

    function dividendTax(dividends, otherIncome, year) {
      const tax = TAX_YEARS[year];
      const allowance = personalAllowance(otherIncome + dividends, tax.allowance);
      const unusedPersonalAllowance = Math.max(0, allowance - otherIncome);
      const dividendsAfterPersonalAllowance = Math.max(0, dividends - unusedPersonalAllowance);
      const taxableDividends = Math.max(0, dividendsAfterPersonalAllowance - 500);
      let remaining = taxableDividends;
      let bandPosition = Math.max(0, otherIncome - allowance) + Math.min(500, dividendsAfterPersonalAllowance);
      const limits = [50270 - allowance, 125140 - allowance];
      let total = 0;
      for (let index = 0; index < limits.length; index++) {
        const available = Math.max(0, limits[index] - bandPosition);
        const slice = Math.min(remaining, available);
        total += slice * tax.dividendRates[index];
        remaining -= slice;
        bandPosition += slice;
      }
      return total + remaining * tax.dividendRates[2];
    }

    function employeeNi(salary, year) {
      const taxable = Math.max(0, salary - TAX_YEARS[year].allowance);
      return Math.min(taxable, TAX_YEARS[year].employeeNiUpper - TAX_YEARS[year].allowance) * TAX_YEARS[year].employeeNiRate +
        Math.max(0, salary - TAX_YEARS[year].employeeNiUpper) * 0.02;
    }

    function employerNi(salary, year) {
      return Math.max(0, salary - TAX_YEARS[year].employerNiThreshold) * TAX_YEARS[year].employerNiRate;
    }

    function estimatePersonalTax(year) {
      const state = getState();
      const assumptions = taxInput(year);
      const salary = Math.max(0, Number(assumptions.salary) || 0);
      const pensionIncome = Math.max(0, Number(assumptions.personalPension) || 0);
      const dividends = Math.max(0, state.dividends.filter(item => isInTaxYear(item.date, year) && item.date <= localDate()).reduce((sum, item) => sum + Number(item.amount || 0), 0));
      const incomeTax = scottishIncomeTax(salary + pensionIncome, year, salary + pensionIncome + dividends);
      const payeTax = scottishIncomeTax(salary, year);
      const dividendTaxEstimate = dividendTax(dividends, salary + pensionIncome, year);
      return { salary, pensionIncome, dividends, incomeTax, payeTax, dividendTax: dividendTaxEstimate, totalTax: incomeTax + dividendTaxEstimate, employeeNi: employeeNi(salary, year) };
    }

    function corporationTax(profit) {
      if (profit <= 0) return 0;
      if (profit <= 50000) return profit * 0.19;
      if (profit >= 250000) return profit * 0.25;
      return profit * 0.25 - (250000 - profit) * 0.015;
    }

    function estimateCompanyTax(accountingYear, taxYear) {
      const state = getState();
      const [periodStart, periodEnd] = yearBounds(accountingYear);
      const today = localDate();
      const end = today < periodEnd ? today : periodEnd;
      const elapsedDays = end < periodStart ? 0 : Math.floor((new Date(`${end}T00:00:00`) - new Date(`${periodStart}T00:00:00`)) / 86400000) + 1;
      const periodDays = Math.floor((new Date(`${periodEnd}T00:00:00`) - new Date(`${periodStart}T00:00:00`)) / 86400000) + 1;
      const factor = Math.min(1, elapsedDays / periodDays);
      const income = state.income.filter(item => item.date >= periodStart && item.date <= end).reduce((sum, item) => sum + Number(item.amount || 0), 0);
      const expenses = state.expenses.filter(item => item.date >= periodStart && item.date <= end);
      const allowable = expenses.filter(item => item.taxTreatment === "Allowable").reduce((sum, item) => sum + Number(item.amount || 0), 0);
      const reviewed = expenses.filter(item => !item.taxTreatment || item.taxTreatment === "Needs review").reduce((sum, item) => sum + Number(item.amount || 0), 0);
      const disallowable = expenses.filter(item => item.taxTreatment === "Disallowable").reduce((sum, item) => sum + Number(item.amount || 0), 0);
      const pension = state.pension.filter(item => item.date >= periodStart && item.date <= end).reduce((sum, item) => sum + Number(item.amount || 0), 0);
      const salary = Math.max(0, Number(taxInput(taxYear).salary) || 0) * factor;
      const employerNic = employerNi(Number(taxInput(taxYear).salary) || 0, taxYear) * factor;
      const baseCosts = allowable + pension + salary + employerNic;
      return {
        income, salary, employerNic, pension, allowable, reviewed, disallowable, factor,
        lowTax: corporationTax(income - baseCosts - reviewed),
        highTax: corporationTax(income - baseCosts)
      };
    }

    function renderTaxEstimates(year = getCurrentYear()) {
      const today = localDate();
      const taxYear = taxYearForAccountingYear(year);
      if (!canCalculateTaxEstimates()) {
        return `<div class="notice neutral" style="margin-bottom:14px">${esc(taxCalculationNotice())} Manual tax tracking and all other features continue to work.</div>`;
      }
      if (!TAX_YEARS[taxYear]) {
        return `<div class="notice" style="margin-bottom:14px">Tax estimates are currently available for 2025–26 and 2026–27. The manual tax register below is shown for accounting year ${esc(year)}.</div>`;
      }
      const personalEstimate = estimatePersonalTax(taxYear);
      const personal = `<section class="card panel tax-estimate"><div class="panel-head"><div><div class="panel-title">Your personal tax estimate</div><div class="panel-caption">UK tax year: 6 April ${taxYear.slice(0,4)} to 5 April ${Number(taxYear.slice(0,4)) + 1}</div></div></div>
            <div class="tax-inputs"><label class="field"><span>Yearly salary before deductions (${currencySymbol()})</span><input type="number" min="0" step="100" data-tax-input="salary" data-tax-year="${taxYear}" value="${personalEstimate.salary}" aria-label="Annual director salary for ${taxYear}"><small>Use the gross annual salary from payroll.</small></label><label class="field"><span>Personal pension income (${currencySymbol()})</span><input type="number" min="0" step="100" data-tax-input="personalPension" data-tax-year="${taxYear}" value="${personalEstimate.pensionIncome}" aria-label="Annual personal pension income for ${taxYear}"><small>Company contributions excluded</small></label></div>
            <div class="tax-total"><span>Estimated personal income tax for the year</span><strong>${money(personalEstimate.totalTax)}</strong></div>
            <div class="tax-results"><div><span>Income tax on salary and pension (PAYE estimate)</span><strong>${money(personalEstimate.payeTax)}</strong></div><div><span>Dividend tax included above</span><strong>${money(personalEstimate.dividendTax)}</strong></div><div><span>Dividends recorded so far</span><strong>${money(personalEstimate.dividends)}</strong></div><div><span>Employee National Insurance (separate)</span><strong>${money(personalEstimate.employeeNi)}</strong></div></div>
            <p class="tax-help">The top figure is the estimated tax for the whole year—not the amount still to pay. Payroll may already collect some salary tax through PAYE. The PAYE amount here is an annual estimate, not a payslip calculation; tax on personal pension income may also be due.</p>
          </section>`;
      const estimate = estimateCompanyTax(year, taxYear);
      const companyPeriod = `${year.replace("-", "–")} accounting period · ${dateText(yearBounds(year)[0])} to ${dateText(yearBounds(year)[1])}`;
      const current = year === currentAccountingYear();
      const company = `<section class="card panel tax-estimate"><div class="panel-head"><div><div class="panel-title">Company Corporation Tax estimate</div><div class="panel-caption">${companyPeriod}${current ? ` · recorded up to ${dateText(today)}` : ""}</div></div></div>
            <div class="tax-results"><div><span>Completed work income</span><strong>${money(estimate.income)}</strong></div><div><span>Director salary + employer NI${current ? " (accrued)" : ""}</span><strong>${money(estimate.salary + estimate.employerNic)}</strong></div><div><span>Company pension contributions</span><strong>${money(estimate.pension)}</strong></div><div><span>Expenses marked allowable</span><strong>${money(estimate.allowable)}</strong></div><div><span>Expenses marked disallowable</span><strong>${money(estimate.disallowable)}</strong></div><div><span>Expenses needing review</span><strong>${money(estimate.reviewed)}</strong></div><div><span>Estimated Corporation Tax</span><strong>${estimate.reviewed ? `${money(estimate.lowTax)}–${money(estimate.highTax)}` : money(estimate.highTax)}</strong></div></div>
            <p class="tax-help">Future diary bookings are not counted. If a range is shown, the lower figure assumes expenses marked “Needs review” are allowable; the higher figure does not deduct them. Ask an accountant to confirm allowable costs, payroll and final profit.</p>
          </section>`;
      return `<section class="card panel tax-guide">
            <p class="tax-guide-intro">Personal tax assumes Scottish residence, a standard personal allowance, no other income or reliefs, and dividends recorded in the dashboard. PAYE and National Insurance are annual approximations. Corporation Tax may change after final accounts, expense review, IR35 rules, payroll, or associated-company considerations. Confirm figures with HMRC or an accountant before acting.</p>
            <div class="tax-links">Official sources: <a href="https://www.gov.uk/scottish-income-tax/2025-to-2026-tax-year" target="_blank" rel="noreferrer">Scottish tax 2025–26</a> · <a href="https://www.gov.uk/scottish-income-tax" target="_blank" rel="noreferrer">Scottish tax 2026–27</a> · <a href="https://www.gov.uk/national-insurance-rates-letters" target="_blank" rel="noreferrer">National Insurance</a> · <a href="https://www.gov.uk/tax-on-dividends" target="_blank" rel="noreferrer">dividends</a> · <a href="https://www.gov.uk/corporation-tax-rates" target="_blank" rel="noreferrer">Corporation Tax</a>.</div>
          </section>
          <section class="tax-block"><div class="tax-estimates">${personal}${company}</div></section>`;
    }

    return {
      TAX_YEARS,
      taxInput,
      isInTaxYear,
      personalAllowance,
      scottishIncomeTax,
      dividendTax,
      employeeNi,
      employerNi,
      estimatePersonalTax,
      corporationTax,
      estimateCompanyTax,
      renderTaxEstimates
    };
  }

  window.LocumTax = Object.freeze({ createTaxModule });
})(window);
