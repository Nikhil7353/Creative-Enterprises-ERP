const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen',
  'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function words(n: number): string {
  if (n >= 1e7) return `${words(Math.floor(n / 1e7))} Crore ${words(n % 1e7)}`.trim();
  if (n >= 1e5) return `${words(Math.floor(n / 1e5))} Lakh ${words(n % 1e5)}`.trim();
  if (n >= 1000) return `${words(Math.floor(n / 1000))} Thousand ${words(n % 1000)}`.trim();
  if (n >= 100) return `${ONES[Math.floor(n / 100)]} Hundred ${words(n % 100)}`.trim();
  if (n >= 20) return `${TENS[Math.floor(n / 10)]} ${ONES[n % 10]}`.trim();
  return ONES[n];
}

/** "107500.50" → "One Lakh Seven Thousand Five Hundred and Fifty Paise Only" */
export function amountInWords(value: string | number): string {
  const paise = Math.round(Number(value) * 100);
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return `${rupees ? words(rupees) : 'Zero'}${rest ? ` and ${words(rest)} Paise` : ''} Only`;
}
