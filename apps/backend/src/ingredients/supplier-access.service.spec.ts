import { SupplierAccessService } from "./supplier-access.service";
import type { DdbService } from "../shared/ddb.service";
import type { ConfigService } from "../config/config.service";
describe("Supplier access storage",()=>{
  it("stores encrypted credentials and never returns their values",async()=>{
    let stored:Record<string,unknown>|null=null;
    const ddb={tables:{settings:"settings"},put:jest.fn(async(_t:string,row:Record<string,unknown>)=>{stored=row}),get:jest.fn(async()=>stored)};
    const config={get:()=>"a-long-application-secret-that-stays-on-server"};
    const service=new SupplierAccessService(ddb as unknown as DdbService,config as unknown as ConfigService);
    expect(await service.save("Terroirist","client@example.com","test-secret-value")).toEqual({supplier:"Terroirist",configured:true});
    expect(JSON.stringify(stored)).not.toContain("test-secret-value");
    expect(JSON.stringify(stored)).not.toContain("client@example.com");
    expect(await service.configured("Terroirist")).toBe(true);
  });
  it("refuses off-domain requests before sending credentials or cookies",async()=>{
    const ddb={tables:{settings:"settings"},get:jest.fn(async()=>null)};
    const service=new SupplierAccessService(ddb as unknown as DdbService,{} as ConfigService);
    const session=await service.session("Vds");
    await expect(session(new URL("https://example.com/"))).rejects.toThrow("Redirection fournisseur refusée");
  });
});
