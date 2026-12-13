import { packFromTitle,notenshopSearch } from "./supplier-discovery";
describe("Supplier discovery",()=>{
 it("proposes only explicit single pack sizes",()=>{
  expect(packFromTitle("Carotte +/- 500gr")).toEqual({quantity:.5,unit:"€/kg"});
  expect(packFromTitle("Huile 75cl")).toEqual({quantity:.75,unit:"€/l"});
  expect(packFromTitle("Noix 2 x 500 g")).toEqual({});
  expect(packFromTitle("Jus 500 ml ou 1 l")).toEqual({});
  expect(packFromTitle("Amandes")).toEqual({});
 });
 it("keeps only product links on the expected supplier domain",()=>{
 const html='<a class="product-card__name leading-5" href="https://www.denotenshop.be/amandelen.html">Amandelen</a><a href="https://evil.example/" class="product-item-link">Other</a>';
 expect(notenshopSearch(html)).toEqual([{name:"Amandelen",url:"https://www.denotenshop.be/amandelen.html",taxIncluded:true}]);
 });
});
