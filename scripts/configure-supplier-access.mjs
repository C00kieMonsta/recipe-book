// Run locally only: node --env-file=.env.mcp.local scripts/configure-supplier-access.mjs [file]
import { readFile } from "node:fs/promises";
const file=process.argv[2]??"supplier-credentials.txt";
const text=await readFile(file,"utf8");
const base=process.env.RECIPE_BOOK_API_URL;
const apiKey=process.env.RECIPE_BOOK_API_KEY;
if(!base?.startsWith("https://")||!apiKey)throw new Error("Configure the local MCP environment first");
for(const block of text.trim().split(/\n\s*\n/)) {
 const fields=Object.fromEntries(block.split(/\r?\n/).flatMap(line=>{const m=line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);return m?[[m[1],m[2]]]:[]}));
 const value=prefix=>Object.entries(fields).find(([key])=>key.startsWith(prefix))?.[1];
 const url=value("URL"),email=value("EMAIL"),password=value("PWD");
 if(!url||!email||!password)continue;
 const supplier=({"vds-food.com":"Vds","shop.terroirist.be":"Terroirist","www.delhaize.be":"Delhaize"})[new URL(url).hostname];
 if(!supplier)continue;
 const response=await fetch(base+"/supplier-prices/accounts",{method:"POST",redirect:"error",headers:{authorization:"Bearer "+apiKey,"content-type":"application/json"},body:JSON.stringify({supplier,email,password}),signal:AbortSignal.timeout(30000)});
 if(!response.ok)throw new Error(`${supplier}: configuration failed (HTTP ${response.status})`);
 console.log(`${supplier}: configured`);
}
