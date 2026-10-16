import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const label = 'com.fasti.growth-studio';
const file = path.join(os.homedir(),'Library/LaunchAgents',`${label}.plist`);
const domain = `gui/${process.getuid()}`;
// launchd cannot open log files beneath macOS-protected Desktop folders.
const dataDir = path.resolve(process.env.MARKETING_DATA_DIR || path.join(here, 'data'));
const logDir = path.join(os.homedir(), 'Library/Logs/FastiGrowthStudio');
const xml = value => String(value).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
const launch = (...args) => execFileSync('/bin/launchctl',args,{encoding:'utf8'});
const action = process.argv[2];
if (process.platform !== 'darwin') throw new Error('This installer uses macOS launchd. On a server, run server.mjs under your process supervisor with a persistent data directory.');
if (action === 'install') {
  mkdirSync(path.dirname(file),{recursive:true}); mkdirSync(logDir,{recursive:true,mode:0o700}); mkdirSync(dataDir,{recursive:true,mode:0o700});
  // Replace only this studio's own service definition.
  if (existsSync(file)) { try { launch('bootout',domain,file); } catch {} }
  writeFileSync(file,`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>${xml(path.join(here,'server.mjs'))}</string></array>
<key>WorkingDirectory</key><string>${xml(path.resolve(here,'../..'))}</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(process.env.PATH)}</string><key>MARKETING_DATA_DIR</key><string>${xml(dataDir)}</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>30</integer>
<key>StandardOutPath</key><string>${xml(path.join(logDir,'service.log'))}</string>
<key>StandardErrorPath</key><string>${xml(path.join(logDir,'service-error.log'))}</string>
</dict></plist>`,{mode:0o600});
  launch('bootstrap',domain,file);
  console.log('Installed Fasti Growth Studio. It starts at login and restarts after a crash. Dashboard: http://127.0.0.1:4318');
} else if(action === 'uninstall') {
  if(existsSync(file)) { try { launch('bootout',domain,file); } catch {} unlinkSync(file); }
  console.log('Removed background service. Your library, queue, and credentials are preserved.');
} else if(action === 'status') {
  console.log(launch('print',`${domain}/${label}`));
} else { console.log('Usage: node marketing/automation/service.mjs install|status|uninstall'); }
