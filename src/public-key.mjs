// Prints the application's public key (used by the Worker to check Discord's signatures).
const res = await fetch('https://discord.com/api/v10/applications/@me', { headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` } });
if (!res.ok) {
  console.error(`Could not read the application (${res.status}). Is DISCORD_BOT_TOKEN correct?`);
  process.exit(1);
}
process.stdout.write((await res.json()).verify_key);
