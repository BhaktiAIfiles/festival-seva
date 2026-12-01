// Festival Seva settings. These values are safe to publish: the Supabase "anon" key only
// allows what the database's row-level security rules allow. Never put the service_role key here.
window.FS_CONFIG = {
  supabaseUrl: "",        // e.g. https://abcdefgh.supabase.co
  supabaseAnonKey: "",    // Project Settings > API > anon public key
  stripeMonthly: "",      // Stripe Payment Link for $1/month
  stripeYearly: "",       // Stripe Payment Link for $12/year
  // Sign-in choices shown on the sign-in page. Each must also be turned on in Supabase > Authentication > Sign In / Providers.
  providers: ["google"],   // add "github", "azure" (Microsoft), "apple", "facebook" once enabled
  developerEmail: "festival@launchfield.app",
  siteUrl: "https://festival.launchfield.app"
};
