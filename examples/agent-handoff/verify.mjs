// No connections or external dependencies. Report bad settings by name only.
function accepts(value, protocols) {
  if (!value || !URL.canParse(value)) return false;
  const url = new URL(value);
  return !!url.hostname && protocols.includes(url.protocol);
}

const checks = {
  DATABASE_URL: accepts(process.env.DATABASE_URL, ["postgres:", "postgresql:"]),
  REDIS_URL: accepts(process.env.REDIS_URL, ["redis:", "rediss:"]),
};

const invalid = Object.keys(checks).filter((key) => !checks[key]);
if (invalid.length) {
  console.error(`Missing or invalid: ${invalid.join(", ")}`);
  process.exitCode = 1;
} else {
  console.log("Database and cache configuration passed.");
}
