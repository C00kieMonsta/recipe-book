import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs, parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
import { createApiKey } from "./create-api-key.mjs";

export const PRODUCTION_API_URL =
  "https://d1vq7za6dlbnsc.cloudfront.net/api/admin";
const PARAMETER = "/la-table-amelie/production/API_KEYS";
const APP_DIR = "/home/ec2-user/la-table-amelie";

function run(command, args, input) {
  const result = spawnSync(command, args, {
    input,
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      result.error?.message || result.stderr.trim() || `${command} failed`,
    );
  return result.stdout.trim();
}

// Only hashes cross SSH or enter SSM. The raw client key remains in the local file.
const activateScript = `
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const {parseEnv}=require('node:util');
const envPath='${APP_DIR}/apps/backend/.env';
const original=fs.readFileSync(envPath,'utf8');
const env=parseEnv(original);
if(env.NODE_ENV!=='production'||env.INGREDIENTS_TABLE!=='ta-ingredients-prod')throw new Error('Production environment mismatch');
if(!fs.readFileSync('${APP_DIR}/apps/backend/dist/auth/admin.guard.js','utf8').includes('rbk_'))throw new Error('Deploy API key support before issuing production keys');
const text=execFileSync('aws',['ssm','get-parameter','--region',process.argv[2],'--name','${PARAMETER}','--with-decryption','--query','Parameter.Value','--output','text'],{encoding:'utf8'}).trim();
const keys=JSON.parse(text);
if(!Array.isArray(keys)||keys.some(k=>!k.name||!/^[a-f0-9]{64}$/.test(k.sha256)||!['read','write'].includes(k.access)))throw new Error('Invalid production API_KEYS');
const line='API_KEYS='+JSON.stringify(keys);
const updated=/^API_KEYS=.*$/m.test(original)?original.replace(/^API_KEYS=.*$/m,()=>line):original.trimEnd()+'\\n\\n'+line+'\\n';
const backup=envPath+'.before-mcp-'+Date.now();
fs.writeFileSync(backup,original,{mode:0o600,flag:'wx'});
const next=envPath+'.mcp-next';
fs.writeFileSync(next,updated,{mode:0o600,flag:'wx'});
fs.renameSync(next,envPath);
execFileSync('pm2',['restart','la-table-amelie-api','--update-env'],{encoding:'utf8'});
(async()=>{
for(let attempt=0;attempt<15;attempt++){
try{const response=await fetch('http://localhost:3001/health',{signal:AbortSignal.timeout(2000)});if(response.ok){console.log('Production API key hashes loaded. Health: OK.');return;}}catch{}
await new Promise(resolve=>setTimeout(resolve,1000));
}
fs.writeFileSync(envPath,original,{mode:0o600});
execFileSync('pm2',['restart','la-table-amelie-api','--update-env'],{encoding:'utf8'});
throw new Error('Production health check failed. Previous backend environment restored.');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
`;

export function createProductionApiKey(
  {
    name,
    access = "read",
    output = ".env.mcp.local",
    profile = process.env.AWS_PROFILE || "production",
    region = "eu-north-1",
    sshKey = join(homedir(), ".ssh/la-table-amelie-key.pem"),
  },
  execute = run,
) {
  if (existsSync(output))
    throw new Error(`Client file already exists: ${output}`);
  if (!existsSync(sshKey)) throw new Error(`SSH key not found: ${sshKey}`);
  if (!/^[a-z]{2}-[a-z]+-\d$/.test(region))
    throw new Error("Invalid AWS region");
  const aws = (...args) =>
    execute("aws", [
      ...args,
      "--profile",
      profile,
      "--region",
      region,
      "--output",
      "json",
      "--no-cli-pager",
    ]);
  const instances = JSON.parse(
    aws(
      "ec2",
      "describe-instances",
      "--filters",
      "Name=tag:Name,Values=la-table-amelie-backend",
      "Name=instance-state-name,Values=running",
      "--query",
      "Reservations[].Instances[].PublicIpAddress",
    ),
  );
  if (instances.length !== 1 || !/^\d{1,3}(\.\d{1,3}){3}$/.test(instances[0]))
    throw new Error("Expected one running Recipe Book production instance");
  const sshArgs = [
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ConnectTimeout=10",
    "-i",
    sshKey,
    `ec2-user@${instances[0]}`,
  ];
  execute("ssh", [
    ...sshArgs,
    "test -r /home/ec2-user/la-table-amelie/apps/backend/.env",
  ]);
  let existing = [];
  try {
    existing = JSON.parse(
      JSON.parse(
        aws("ssm", "get-parameter", "--name", PARAMETER, "--with-decryption"),
      ).Parameter.Value,
    );
  } catch (error) {
    if (!error.message.includes("ParameterNotFound")) throw error;
  }
  const temp = mkdtempSync(join(tmpdir(), "recipe-book-production-key-"));
  try {
    const backendEnv = join(temp, ".env");
    writeFileSync(backendEnv, `API_KEYS=${JSON.stringify(existing)}\n`, {
      mode: 0o600,
    });
    const result = createApiKey({
      name,
      access,
      apiUrl: PRODUCTION_API_URL,
      backendEnv,
      output,
    });
    const hashes = parseEnv(readFileSync(backendEnv, "utf8")).API_KEYS;
    aws(
      "ssm",
      "put-parameter",
      "--name",
      PARAMETER,
      "--type",
      "SecureString",
      "--value",
      hashes,
      "--overwrite",
    );
    execute("ssh", [...sshArgs, `node - ${region}`], activateScript);
    return {
      name: result.name,
      access: result.access,
      output: result.output,
      apiUrl: PRODUCTION_API_URL,
    };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { values } = parseArgs({
      options: {
        name: { type: "string" },
        access: { type: "string", default: "read" },
        output: { type: "string", default: ".env.mcp.local" },
        profile: {
          type: "string",
          default: process.env.AWS_PROFILE || "production",
        },
        region: { type: "string", default: "eu-north-1" },
        "ssh-key": {
          type: "string",
          default: join(homedir(), ".ssh/la-table-amelie-key.pem"),
        },
      },
    });
    if (!values.name)
      throw new Error(
        "Usage: pnpm mcp:key --name your-name [--access read|write] [--output .env.person.local]",
      );
    const result = createProductionApiKey({
      ...values,
      sshKey: values["ssh-key"],
    });
    console.log(
      `Created production ${result.access} key '${result.name}'. Local credentials: ${result.output}`,
    );
    console.log(
      `Production API: ${result.apiUrl}. Hash stored in SSM and activated on the backend.`,
    );
  } catch (error) {
    console.error(error.message);
    console.error(
      "If issuance reached SSM, the client file is retained locally. Check SSM and backend activation before retrying.",
    );
    process.exitCode = 1;
  }
}
