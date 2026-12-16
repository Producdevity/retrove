/** A document whose canvas measures every character as half the font size wide. */
export function measuringDocument(overrides = {}){
 const canvas={font:'',save(){},restore(){},measureText(text){return {width:text.length*Number(/([\d.]+)px/.exec(this.font)[1])/2};},...overrides};
 return {createElement:()=>({getContext:()=>canvas})};
}
