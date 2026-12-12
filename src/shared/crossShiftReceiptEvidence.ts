// Cross-shift evidence is stored on the original receipt, not posted to stock.
export const crossShiftDipMarker=(lineId:string)=>'[CROSS_SHIFT_RECEIPT:'+lineId+']';
export function validCrossShiftTime(arrival:string,event:string,now=Date.now()):boolean {
  const a=Date.parse(arrival),e=Date.parse(event);
  return Number.isFinite(a)&&Number.isFinite(e)&&e>=a&&e<=now;
}
export function validCrossShiftReason(value:unknown):value is string {
  return typeof value==='string'&&value.trim().length>=5&&value.trim().length<=500;
}
export function istInputToIso(value:string):string {
  return new Date(value+':00+05:30').toISOString();
}
