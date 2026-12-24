// Calculator fields: the answers become numbers, the formulas are worked out as the visitor types (the server counts again).
// Needs the rules part (pfShown); pfCompute, pfEval and the rest are in logic-formula.js.
(function(){
var pfShown=$.shown;
/*@include logic-formula.js*/
// Money in the sub-account's currency (data-cur) and number style (data-loc), as the server writes it.
function fmt(v,f,cur,loc){
  var n=Math.round(v*100)/100;loc=loc||'de-DE';
  if(f==='currency'&&cur&&cur!=='EUR')try{return new Intl.NumberFormat(loc,{style:'currency',currency:cur,minimumFractionDigits:2,maximumFractionDigits:2}).format(n)}catch(e){}
  var s=new Intl.NumberFormat(loc,{minimumFractionDigits:f==='currency'?2:0,maximumFractionDigits:2}).format(n);
  return f==='currency'?s+' €':f==='percent'?s+' %':s}
$.on('refresh',function(){
  var vars=pfCompute(SPEC,$.raw());
  SPEC.f.forEach(function(e){
    if(e.k!=='calc')return;
    var q=$.q(e.id);
    if(!q||q.hidden)return;
    var v=vars[e.vn],out=q.querySelector('.pf-calc-v'),h=q.querySelector('input[type=hidden]');
    if(out)out.textContent=fmt(v,q.getAttribute('data-fmt'),q.getAttribute('data-cur'),q.getAttribute('data-loc'));
    if(h)h.value=String(Math.round(v*100)/100)})});
})();
