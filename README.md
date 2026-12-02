# Mallard

A mobile-first, local-only cashflow planning web app. New installs start with a blank data set. Personal financial information is stored in the browser's local storage and is not uploaded by the app.

## Included
- First-launch introduction with an interactive fictional cash-flow example; users can skip and replay it later
- Dashboard forecast windows: 7 days, 30 days, rolling 90 days, current calendar quarter, and 1 year
- User-defined green, warning, and critical balance thresholds, including negative thresholds
- Projected-balance status and in-app warnings based on the selected forecast window
- Guided setup wizard with saved progress: account approach, recurring income, bill review and priority labels, everyday spending estimate, and final starting balance
- Recurring scheduled income forecasting (weekly, biweekly, monthly, or every 30 days)
- Interactive daily balance chart with personalized threshold lines
- Overview and adjustable forecast timeline with daily running balance
- Manual transactions, recurring bills, and purchase affordability planning
- Workday logging with cumulative weekly Anytime Pay cap and exact cashout entry
- Paycheck assumptions with Quick Estimate and Detailed Estimate modes
- Effective-dated wage history and optional garnishment deductions
- Local browser storage and JSON export/restore backups

## Paycheck estimator
- Quick Estimate applies the percentage selected by the user to gross pay.
- Detailed Estimate uses the 2026 IRS Publication 15-T annual percentage method for federal withholding, including filing status, W-4 Step 2, Steps 3 and 4.
- Social Security and Medicare use 2026 employee rates and the Social Security wage base; year-to-date wages can be entered to improve wage-base and Additional Medicare estimates.
- Colorado state withholding uses the 2026 Colorado DR 1098 worksheet's 4.40% method and standard allowance, with optional DR 0004 annual allowance and extra withholding fields. Colorado FAMLI defaults to the 2026 employee contribution share of 0.44%; employer size and private-plan details can affect payroll treatment, so users can override the rate.
- States without wage income tax are recognized. For other states, a state withholding estimate must be entered manually until a verified state-specific calculation is implemented. State program contributions and local taxes are optional user-entered rates.
- Garnishment is optional. Users enter the actual amount or percentage and any order-specific protected amount. The app does not decide legal eligibility, priority, or maximum garnishment limits.
- The current forecast/payday model is weekly. Detailed withholding is calculated on a weekly pay-period basis. If a state with income tax is not yet supported, a state withholding rate must be explicitly entered before the paycheck is counted in the forecast.
- Payroll calculations are planning estimates, not payroll advice or a guarantee of actual withholding.

## Annual rules maintenance
The bundled detailed payroll rules are versioned for tax year 2026. Before publishing a new tax-year release, maintainers must review and update: federal withholding tables and FICA rates/wage bases; every supported state's withholding method and forms; state paid-leave/disability contributions; local payroll taxes where supported; and federal/state garnishment rules and disclosures. Re-test all calculation fixtures against official current-year publications. The app does not silently download tax rules or send user data to check for updates. If rules are not updated for a new year, publish an explicit warning and use Quick Estimate until a verified rules release is available.

Official sources for the 2026 rules currently implemented:
- IRS Publication 15-T: https://www.irs.gov/publications/p15t
- IRS Publication 15: https://www.irs.gov/publications/p15
- Colorado DR 1098: https://tax.colorado.gov/DR1098
- Colorado DR 0004: https://tax.colorado.gov/DR0004
- Colorado FAMLI 2026 rate notice: https://content.govdelivery.com/accounts/CODLE/bulletins/4005988
- U.S. Department of Labor garnishment fact sheet: https://www.dol.gov/agencies/whd/fact-sheets/30-cppa

## Privacy and storage
- App data is stored in browser local storage on the current device and browser profile.
- The app does not transmit financial or paycheck data to a backend.
- No bank connections or paystub uploads are used.
- Local storage is not encrypted by the app and is not cloud backup. Anyone with access to the unlocked device/browser profile may be able to view the data. Export backups carefully and protect them.
- The static host will still receive ordinary website requests and may keep standard server logs. Those requests do not include the app's local financial records.

## Run locally
Serve this folder over localhost (for example with Python's `http.server`) and open it in a browser. Service-worker installation requires HTTPS or localhost.

## Install on iPhone
1. Host the folder on an HTTPS static host.
2. Open the HTTPS address in Safari on the iPhone.
3. Tap Share -> Add to Home Screen.
4. Export a backup regularly and store it somewhere safe.

## Testing notes
This release has been checked for JavaScript syntax, required DOM ID references, and archive integrity. The guided setup stores recurring income and bills locally and adds a weekly everyday-spending estimate when selected. It has not yet received a full cross-browser or iPhone Safari acceptance test. The new introductory demo uses fictional example data only. The app currently forecasts one combined starting balance; separate multi-account balances and account-to-account transfers are not yet implemented.


## Version 9 changes (inherited)
- Uses the GitHub Safe v1 blank starter-data baseline.
- Adds expense end conditions (never, date, payment count), adjustable amount/date tags, and unknown-amount placeholders.
- Adds split-payment what-if scenarios, compact preview/apply controls, and interactive chart point details.
- UI terminology is updated from Bills to Expenses.
- Starting balance of $0 is supported in guided setup.

## Version 9

Version 9 adds:
- Recurring expense end rules: no end date, a specific end date, or a fixed number of scheduled payments.
- Expense classifications for Essential, Adjustable amount, Adjustable date, and Optional.
- Placeholder expenses when the amount is not yet known, plus suggested expense names such as utilities, phone, internet, insurance, rent, and car payments.
- Split-payment what-if scenarios. The user chooses the first payment amount and both payment dates; the remaining amount is calculated automatically. Preview is separate from applying the scenario.
- Smaller side-by-side preview/apply controls.
- Interactive forecast chart details. Tapping or clicking along the chart reveals the nearest daily date and exact projected balance.
- A zero starting balance is accepted in guided setup.
- Expense terminology replaces Bills in the user-facing navigation and forms.

The v9 starter data is blank and generic, using the clean GitHub Safe v1 seed template. Existing local browser data is stored separately and is not replaced by the blank starter file when an existing local profile is already present.


## Version 10: Mallard rebrand
- Rebrands the app as Mallard and updates the browser title and home-screen name.
- Uses the supplied Mallard feather artwork for the in-app brand mark and app icons.
- Applies a mallard-inspired palette: deep forest green, teal, warm ivory, copper, and antique gold.
- Preserves v9 forecasting, setup, expenses, split-payment scenarios, payroll estimates, and local-only data behavior.
- Keeps the existing browser storage key for same-origin profile continuity.

## Version 11 branding correction

Version 11 uses the exact supplied Mallard feather-and-wordmark artwork for all app icon sizes, the Apple touch icon, the header mark, and the welcome screen. Icon assets preserve the full square artwork rather than a cropped legacy symbol. The service-worker cache is versioned `mallard-v11` to ensure updated assets are fetched. Existing local browser data remains under the same storage key.
