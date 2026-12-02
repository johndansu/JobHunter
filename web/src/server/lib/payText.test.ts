import { describe, expect, it } from "vitest";
import { jobicySalary } from "../sources/feeds";
import { payFromText } from "./payText";
import { formatSalary, makeSalary, payLabel } from "./salary";

/** "min–max CUR/period" (with the basis), "blank" when only a quote is kept, or null. */
function read(text: string, location: string | null = "United States", countries: string[] = ["US"]) {
  const r = payFromText(text, location, countries);
  if (!r) return null;
  if (!r.salary) return "blank";
  const s = r.salary;
  return `${s.min ?? ""}–${s.max ?? ""} ${s.currency}/${s.period}${r.info.basis ? ` ${r.info.basis}` : ""}${r.info.several ? " several" : ""}`;
}

describe("pay read from posting text: real wordings", () => {
  it.each([
    ["Pay Range\n$212,000—$265,000 USD", "212000–265000 USD/year"],
    ["Pay: $50–$70/hour", "50–70 USD/hour"],
    ["The base salary range is $190-225K, with flexibility.", "190000–225000 USD/year base"],
    ["The base pay range for this position is $101,000.00 - 135,000.00 - 169,000.00 USD Annual", "101000–169000 USD/year base"],
    ["Hourly Rate: $24.25", "24.25–24.25 USD/hour"],
    ["The estimated base pay range per hour for this role is:\n$15—$18.32 USD", "15–18.32 USD/hour base"],
    ["Salary: $167,149/year – $190,000.00/year", "167149–190000 USD/year"],
    ["Pay rate starts at $30/hour.", "30– USD/hour"],
    ["* Salary up to €100k + bonus", "–100000 EUR/year"],
    ["Compensation: PHP 35,000- PHP 40,000/ month", "35000–40000 PHP/month"],
    ["Salary: ₦600,000 – ₦800,000 monthly net", "600000–800000 NGN/month"],
    ["Spain pay range\n€49.000—€64.000 EUR", "49000–64000 EUR/year"],
    ["Hourly rate: 35 - 45 EUR. B2B contract.", "35–45 EUR/hour"],
    ["Pay: 60-83 PLN hourly net plus commission", "60–83 PLN/hour"],
    ["The annual base salary for this role is between $82,000 USD and $115,000 USD, and is commission-eligible.", "82000–115000 USD/year base"],
    ["Salary: up to Â£55,000 pa - DOE", "–55000 GBP/year"],
    ["This role has a minimum annual salary of $151,200 USD, a midpoint of $177,900 USD, and a maximum salary of $204,500 USD.", "151200–204500 USD/year"],
  ])("%s", (text, want) => expect(read(text)).toBe(want));

  it("keeps base pay apart from on-target earnings and total pay", () => {
    expect(read("Base salary is $60,000 to $70,000 annually, with $85,000 to $105,000 OTE (on-target earnings, base plus variable) at target.")).toBe("60000–70000 USD/year base");
    expect(read("Base salary: $120,000 to $160,000 annually.\nOTE (on-target earnings, base plus variable): $170,000 to $230,000.")).toBe("120000–160000 USD/year base");
    expect(read("Compensation: $100,000 - $120,000 base salary, plus uncapped commission, with a total expected compensation range of $200,000–$220,000+, depending on experience.")).toBe("100000–120000 USD/year base");
    expect(read("Total Target Cash Pay Range: $71,700 - $129,500, inclusive of target incentives\nBase Pay Range: $43,020 - $77,700")).toBe("43020–77700 USD/year base");
    expect(read("The salary range for this role is $250,000 - $315,000 OTE.")).toBe("250000–315000 USD/year ote");
    expect(read("Compensation plan totals $50K-$89K, which consists of a base salary plus a monthly productivity incentive.")).toBe("50000–89000 USD/year total");
  });

  it("spans several ranges and says so", () => {
    expect(read("The salary for Analyst level is $129,000 - $179,000 annually.\nThe salary for Sr. Analyst level is $157,000 - $205,000 annually.")).toBe("129000–205000 USD/year several");
  });
});

describe("pay read from posting text: currency", () => {
  it("doesn't read \"is $\" as Singapore dollars", () => expect(read("The salary range for this position is $130,000-$150,000.")).toBe("130000–150000 USD/year"));
  it("reads named dollars", () => {
    expect(read("Salary: CA$173,000 – CA$192,000 per year.", "Canada", ["CA"])).toBe("173000–192000 CAD/year");
    expect(read("Base Salary Band\n$172,160—$236,720 SGD", "Singapore", ["SG"])).toBe("172160–236720 SGD/year base");
  });
  it("leaves an unnamed $ blank where it may not be US dollars", () => {
    expect(read("Salary range: $40,000 - $60,000 a year", "Toronto, Canada", ["CA"])).toBe("blank");
    expect(read("Salary range: $40,000 - $60,000 a year", null, ["CA", "US"])).toBe("blank");
    expect(read("Compensation range: $60,000 - $65,000 + commission CAD")).toBe("blank");
  });
  it("treats an unnamed $ as US dollars in New Mexico and for worldwide jobs", () => {
    expect(read("Salary range: $40,000 - $60,000 a year", "New Mexico", ["US"])).toBe("40000–60000 USD/year");
    expect(read("Pay: $20/hour", null, ["NG", "CA", "IN", "BR", "PH"])).toBe("20–20 USD/hour");
  });
  it("doesn't turn Colombian pesos into US dollars", () => {
    expect(read("Compensation: The salary for the Product Data Intern is $2.800.000 COP monthly.", "Anywhere", [])).toBe("2800000–2800000 COP/month");
  });
  it("leaves two currencies blank", () => expect(read("Salary:\nIndia: ₹60,000 – ₹125,000 per month\nUS remote: US$7,000 – US$11,000 per month")).toBe("blank"));
});

describe("pay read from posting text: what isn't pay", () => {
  it.each([
    "TRM is a Series C company with $220M in total funding.",
    "Personal learning and development budget of USD 2,000 per year",
    "Monthly Coworking Allowance: $200/month to rent desks",
    "Experience closing new deals larger than $10,000 in annual revenue",
    "Pay: $1.25 - $1.40 per minute",
    "You may receive a variable bonus which can range up to $35,100.",
    "Referral bonus of $1,500 - $2,500 per hire",
    "You earn 50% of revenue: typically USD 100-500 a month per referred company",
    "We serve 25,000 customers in 60 countries.",
  ])("%s", (text) => expect(read(text)).toBeNull());

  it("won't guess the period, a typo, or which of two rates applies", () => {
    expect(read("Competitive salary of $2000-$3000 and benefits")).toBe("blank");
    expect(read("Base salary range: $165–$180, plus bonus")).toBe("blank");
    expect(read("Compensation Range: $60,000,00 - $65,000.00 a year")).toBe(null);
    expect(read("Compensation:\n$140/hour (regular rate) and $150/hour (premium rate)")).toBe("blank");
    expect(read("The US base salary range for this position is $126,900 $158,600 + bonus.")).toBe("blank");
  });
  it("keeps the sentence it read", () => {
    expect(payFromText("About us.\nPay Range\n$212,000—$265,000 USD", null, ["US"])!.info).toEqual({ from: "text", quotes: ["Pay Range — $212,000—$265,000 USD"], basis: null, several: false, periodInferred: true });
  });
});

describe("pay fields and labels", () => {
  it("reads Jobicy's pay with its own period", () => {
    expect(jobicySalary({ salaryMin: 27, salaryMax: 31, salaryCurrency: "USD", salaryPeriod: "hourly" } as never)).toEqual({ min: 27, max: 31, currency: "USD", period: "hour" });
    expect(jobicySalary({ salaryMin: 638350, salaryMax: 751000, salaryCurrency: "PLN", salaryPeriod: "yearly" } as never)).toEqual({ min: 638350, max: 751000, currency: "PLN", period: "year" });
    expect(jobicySalary({} as never)).toBeNull();
  });
  it("keeps cents and doesn't round", () => {
    expect(makeSalary(18.5, 19.25, "USD", "per-hour-wage")).toEqual({ min: 18.5, max: 19.25, currency: "USD", period: "hour" });
    expect(formatSalary({ min: 18.5, max: 20, currency: "USD", period: "hour" })).toBe("$18.50–$20 / hour");
    expect(formatSalary({ min: 168000, max: 177500, currency: "CAD", period: "year" })).toBe("CA$168k–CA$177.5k / year");
  });
  it("says from / up to, and what kind of pay", () => {
    const info = { from: "text" as const, quotes: [], basis: "ote" as const, several: true, periodInferred: false };
    expect(formatSalary({ min: null, max: 100000, currency: "EUR", period: "year" })).toBe("up to €100k / year");
    expect(formatSalary({ min: 30, max: null, currency: "USD", period: "hour" })).toBe("from $30 / hour");
    expect(payLabel({ salaryMin: 90000, salaryMax: 120000, salaryCurrency: "USD", salaryPeriod: "year", salaryInfo: info })).toBe("$90k–$120k / year (with commission at target, varies by location or level)");
    expect(payLabel({ salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null, salaryInfo: info })).toBeNull();
  });
});
