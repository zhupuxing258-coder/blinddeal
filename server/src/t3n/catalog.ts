export const templates = [
  { id: 'salary', title: 'Salary Offer', currency: 'USD', unit: 'year' },
  { id: 'freelance', title: 'Freelance / Agency Quote', currency: 'USD', unit: 'project' },
  { id: 'seed', title: 'Angel / Seed Valuation', currency: 'USD', unit: 'pre-money' },
  { id: 'cofounder', title: 'Co-Founder Split', currency: '%', unit: 'equity' },
  { id: 'custom', title: 'Custom', currency: 'USD', unit: 'deal' },
]
export const challenges = [
  { id: 'senior-ai-offer', title: 'Senior AI Engineer Offer', template: 'salary', unit: 'year' },
  { id: 'audit-quote', title: 'Smart Contract Audit Quote', template: 'freelance', unit: 'project' },
  { id: 'seed-valuation', title: 'Seed Round Valuation', template: 'seed', unit: 'pre-money' },
] as const
export type ChallengeId = typeof challenges[number]['id']
