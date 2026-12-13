import { extractProductPrice, productUrl } from "./supplier-price-parser";
const html = (p:unknown) => `<script type="application/ld+json">${JSON.stringify(p)}</script>`;
const product = { "@type":"Product",name:"Amandes",offers:{"@type":"Offer",price:"12.50",priceCurrency:"EUR",availability:"https://schema.org/InStock"}};
describe("Supplier price extraction",()=>{
  it("extracts only an explicit EUR product price",()=>{expect(extractProductPrice(html(product))).toEqual({productName:"Amandes",packagePrice:12.5});});
  it("selects an exact supplier SKU without confusing pack sizes",()=>{expect(extractProductPrice(html([{...product,sku:"500g"},{...product,sku:"1kg",offers:{...product.offers,price:20}}]),"1kg").packagePrice).toBe(20);});
  it("rejects aggregates, foreign currency and unavailable products",()=>{for(const patch of [{"@type":"AggregateOffer"},{priceCurrency:"USD"},{availability:"https://schema.org/OutOfStock"},{price:""}])expect(()=>extractProductPrice(html({...product,offers:{...product.offers,...patch}}))).toThrow();});
  it("rejects unrelated prices and ambiguous product lists",()=>{expect(()=>extractProductPrice(html({"@type":"SoftwareApplication",offers:product.offers}))).toThrow();expect(()=>extractProductPrice(html([product,product]))).toThrow();});
  it("restricts URLs to exact supplier hosts and product pages",()=>{for(const u of ["http://www.delhaize.be/p/a","https://www.delhaize.be.evil.test/p/a","https://user:pass@www.delhaize.be/p/a","https://127.0.0.1/p/a","https://www.delhaize.be/checkout"])expect(()=>productUrl(u,"Delhaize")).toThrow();expect(productUrl("https://www.delhaize.be/fr/shop/a","Delhaize").hostname).toBe("www.delhaize.be");});
});
