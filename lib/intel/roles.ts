// lib/intel/roles.ts
//
// The master role list (37 tags) and the industry list (30 tags, at most 2 per
// company), both approved by Peri 2026-12-04. Which client-typed roles map to each tag is
// recorded in docs/intel-role-list.md; the matcher that uses it comes with the
// filters (Step 3). Each tag carries a one-line scope that the Claude tagging
// prompt shows the model.

export const ROLE_TAGS = [
  { tag: "Management consulting", scope: "Analyst or consultant at a consulting firm advising client companies (strategy, operations, tech, healthcare, human capital, sustainability consulting)." },
  { tag: "Strategy and internal consulting", scope: "Strategy, corporate strategy, strategy and operations, internal consulting or chief of staff roles inside a non-consulting company." },
  { tag: "Business analyst", scope: "Business, process, systems or AI transformation analyst: requirements, process improvement, business analysis." },
  { tag: "Operations", scope: "General or business operations, administration, nonprofit operations, sports team operations, loan processing and underwriting support." },
  { tag: "Supply chain and procurement", scope: "Supply chain, logistics planning, procurement, sourcing, vendor management." },
  { tag: "Project management", scope: "Project manager or coordinator, production coordination." },
  { tag: "Product management", scope: "Product manager, associate product manager, product data roles." },
  { tag: "Rotational and leadership programs", scope: "Named rotational, leadership development or early-career program, management trainee." },
  { tag: "Investment banking", scope: "Investment banking, M&A, capital markets advisory." },
  { tag: "Wealth management", scope: "Wealth management, private wealth, private banking, financial planning, client relationship roles at wealth firms." },
  { tag: "Asset management and investing", scope: "Asset management, portfolio analysis, trading, credit, investment research." },
  { tag: "Corporate finance and accounting", scope: "Financial analyst, FP&A, corporate finance, accounting, audit, tax. Also valuation, audit and tax roles, including at consulting and Big Four firms." },
  { tag: "Real estate", scope: "Commercial or residential real estate, development, property and lease management, real estate admin." },
  { tag: "Data analytics", scope: "Data analyst, reporting and BI, data specialist, sports analytics, research and scouting analytics." },
  { tag: "Data science, AI and machine learning", scope: "Data science, data engineering, machine learning, AI model training." },
  { tag: "Software engineering", scope: "Software, front end, back end, full stack or application developer." },
  { tag: "IT, cybersecurity and systems admin", scope: "IT support, cybersecurity, managed services, Salesforce or systems administration." },
  { tag: "Marketing analytics and insights", scope: "Marketing analyst, consumer insights, market research, digital or social analytics." },
  { tag: "Brand marketing", scope: "Brand marketing, brand management, general marketing coordinator, associate or specialist, marketing strategy." },
  { tag: "Digital and social media marketing", scope: "Social media, digital marketing, email, growth, marketing automation or operations, influencer and fan engagement." },
  { tag: "Content and creative", scope: "Content creation, writing, editing, creative, graphic design, digital content, audience development." },
  { tag: "PR and communications", scope: "Public relations, communications, media relations, athletic communications, public or government affairs." },
  { tag: "Agency account management", scope: "Account coordinator, manager or director at a marketing, advertising or PR agency." },
  { tag: "Events and experiential", scope: "Event planning, event marketing or operations, experiential marketing, trade shows." },
  { tag: "Partnerships and sponsorship", scope: "Partnerships, sponsorship sales or activation, brand partnerships." },
  { tag: "Sales", scope: "Sales rep, SDR or BDR, account executive, business development, inside, tech, insurance, ticket and medical device sales. Also loan officer, mortgage or loan origination sales." },
  { tag: "Client and customer service", scope: "Client services, customer service, client support." },
  { tag: "HR and recruiting", scope: "HR business partner, recruiting, talent acquisition, people analytics, compensation, workforce and organizational effectiveness." },
  { tag: "Legal and policy", scope: "Lawyer, legal associate, counsel, IP, trademark, privacy, legal affairs, mediation, policy analyst." },
  { tag: "Life sciences research and lab", scope: "Scientist, research associate, lab, quality control, process development, clinical trials, R&D." },
  { tag: "Biomedical engineering", scope: "Biomedical engineering, medical device engineering." },
  { tag: "Civil, structural and construction engineering", scope: "Civil, structural, geotechnical, transportation, field, construction engineering or management." },
  { tag: "Mechanical, manufacturing and controls engineering", scope: "Mechanical, design, manufacturing, process, controls, automation, robotics, test or systems engineering." },
  { tag: "Sustainability and energy", scope: "Sustainability, ESG, energy analysis, grid and power systems." },
  { tag: "Hospitality and guest services", scope: "Guest services, front desk, concierge, food and beverage." },
  { tag: "Retail, merchandising and e-commerce", scope: "Retail store roles, buying, merchandising, e-commerce operations, live selling." },
  { tag: "Photography and video", scope: "Photographer, photo editing and retouching, studio assistant, video producer." },
] as const

export const NO_ROLE_TAG = "No role tag"
export const ROLE_TAG_NAMES = ROLE_TAGS.map((r) => r.tag) as unknown as [string, ...string[]]

// One or two per company, never more (MAX_INDUSTRY_TAGS).
export const MAX_INDUSTRY_TAGS = 2
export const INDUSTRY_TAGS = [
  "Consulting firm", "Banking and investment banking", "Asset and wealth management", "Insurance", "Fintech and payments",
  "Real estate", "Accounting and professional services", "Legal services", "Technology and software", "Telecommunications",
  "Healthcare providers", "Pharma and biotech", "Medical devices", "Consumer goods", "Food and beverage",
  "Retail and e-commerce", "Fashion and beauty", "Media and entertainment", "Sports", "Advertising, marketing and PR agencies",
  "Hospitality and travel", "Manufacturing and industrial", "Aerospace and defense", "Automotive and transportation",
  "Energy and utilities", "Construction and engineering services", "Government and public sector", "Education",
  "Nonprofit", "Staffing and recruiting",
] as const
export const NOT_CLEAR = "Not clear"
