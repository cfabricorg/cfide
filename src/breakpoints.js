import {StateEffect,StateField} from '@codemirror/state';
import {EditorView,gutter,GutterMarker,keymap} from '@codemirror/view';

const toggle=StateEffect.define();
const lines=StateField.define({
  create:()=>new Set(),
  update(value,tr){
    if(tr.docChanged&&value.size){
      const moved=new Set();
      for(const number of value){
        const line=tr.startState.doc.line(number);
        // Associate with the text after an insertion at the start of the line.
        const pos=tr.changes.mapPos(line.from,1);
        moved.add(tr.newDoc.lineAt(pos).number);
      }
      value=moved;
    }
    for(const effect of tr.effects)if(effect.is(toggle)){
      value=new Set(value);
      if(!value.delete(effect.value))value.add(effect.value);
    }
    return value;
  }
});

export function toggleBreakpoint(view,pos=view.state.selection.main.head){
  const number=view.state.doc.lineAt(pos).number;
  const action=view.state.field(lines).has(number)?'Removed':'Set';
  view.dispatch({effects:[toggle.of(number),EditorView.announce.of(action+' breakpoint marker on line '+number)]});
  return true;
}

class Dot extends GutterMarker {
  constructor(enabled){super();this.enabled=enabled;}
  toDOM(){
    const el=document.createElement('span');
    el.className=this.enabled?'breakpoint marked':'breakpoint';
    el.title=(this.enabled?'Remove':'Set')+' breakpoint (F9) · Marker only, execution will not pause';
    return el;
  }
}
const marked=new Dot(true),empty=new Dot(false);
const margin=gutter({
  class:'cm-breakpoints',
  lineMarker:(view,line)=>view.state.field(lines).has(view.state.doc.lineAt(line.from).number)?marked:empty,
  lineMarkerChange:u=>u.startState.field(lines)!==u.state.field(lines),
  domEventHandlers:{click:(view,line)=>toggleBreakpoint(view,line.from)}
});

export function breakpoints(path,project,save){
  return [
    lines.init(state=>new Set(Array.from(project.get(path)||[]).filter(n=>Number.isInteger(n)&&n>0&&n<=state.doc.lines))),
    margin,keymap.of([{key:'F9',run:toggleBreakpoint}]),
    EditorView.updateListener.of(u=>{
      const value=u.state.field(lines);
      if(value===u.startState.field(lines))return;
      if(value.size)project.set(path,value);else project.delete(path);
      if(!u.docChanged)save();
    })
  ];
}
