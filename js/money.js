// Decimal prices come from the PayPal server in USD. Presentation only.
// Keep dollars explicit even when the reader uses a different local currency.
export function formatUsd(amount, lang) {
  return new Intl.NumberFormat(lang, {
    style: 'currency', currency: 'USD', currencyDisplay: lang === 'en' ? 'symbol' : 'code',
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).format(Number(amount));
}
