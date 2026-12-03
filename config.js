// Festival Seva settings. These values are safe to publish: the Supabase "anon" key only
// allows what the database's row-level security rules allow. Never put the service_role key here.
window.FS_CONFIG = {
  supabaseUrl: "https://pygzpzjpulkqdrogxfsy.supabase.co",
  supabaseAnonKey: "sb_publishable_qttrA1xc59RhNKF45id7rg_IUFAfswn",  // publishable key: safe to share
  stripeMonthly: "https://buy.stripe.com/7sYbJ3b9l7pObxEdJL6Vq0e",   // $1.99 a month
  stripeYearly: "https://buy.stripe.com/4gM00lcdp9xW9pwbBD6Vq0f",    // $16.99 a year
  stripe3Year: "https://buy.stripe.com/eVq7sN3GT11qdFM6hj6Vq0d",     // $24.99 for 3 years (one payment)
  stripeLifetime: "https://buy.stripe.com/eVq8wR6T525ufNUgVX6Vq0g",  // $99 lifetime (one payment)
  // Sign-in choices shown on the sign-in page. Each must also be turned on in Supabase > Authentication > Sign In / Providers.
  providers: ["google"],   // add "github", "azure" (Microsoft), "apple", "facebook" once enabled
  googleClientId: "591507276124-crogmeb1g7953gbn6dnbal6u488g6jjf.apps.googleusercontent.com", // public ID, not a secret
  developerEmail: "festival@launchfield.app",
  siteUrl: "https://festival.launchfield.app"
};
