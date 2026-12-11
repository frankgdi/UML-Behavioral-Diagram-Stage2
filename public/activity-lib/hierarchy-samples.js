/* Six acceptance fixtures with deliberately spaced local layouts and stable IDs. */
(function(root,factory) {
  if(typeof module==='object' && module.exports) module.exports=factory();
  else root.ActivityHierarchySamples=factory();
}(typeof self !== 'undefined' ? self : this,function(){
  const lane=(width=1400,height=800)=>[{id:'L',name:'Activity',x:0,width,height,order:0}];
  const n=(id,label,x,y,type='action',extra={})=>({id,label,x,y,type,lane:'L',...({decision:{width:56,height:56},merge:{width:56,height:56},fork:{width:120,height:10},join:{width:120,height:10}}[type]||{width:126,height:46}),...extra});
  const e=(id,from,to,extra={})=>({id,from,to,flowKind:'control',...extra});
  const graph=(nodes,edges,width=640,height=400)=>({lanes:lane(width,height),nodes,edges});
  const child=(id,label,x,y,extra={})=>n(id,label,x,y,'StructuredActivityNode',{subactivityId:id,...extra});
  const ep=(activityId,nodeId,side)=>({activityId,nodeId,port:{side,ratio:.5}});
  function fixture(name,title,g,entry,exit,other={},multiple=false) {
    const parent=graph([n('receive','Receive',40,350),child('sub','Process',640,350,{expandedGeometry:{width:640,height:560}}),n('ship','Ship',1240,350)],[
      e('in','receive','sub',{targetEndpoint:ep('sub',entry,'left'),sourcePort:{side:'right',ratio:.5},targetPort:{side:'left',ratio:.4}}),
      e('out','sub','ship',{sourceEndpoint:ep('sub',exit,'right'),sourcePort:{side:'right',ratio:.6},targetPort:{side:'left',ratio:.5}})
    ],1440,740);
    if(multiple){
      parent.nodes.push(n('data','Order object',40,480,'ObjectNode'),n('log','Audit',1240,480),n('retry','Retry',40,220),n('result','Result',1240,220,'ObjectNode'));
      parent.edges.push(e('in-object','data','sub',{flowKind:'object',label:'Order',targetEndpoint:ep('sub',entry,'top'),targetPort:{side:'left',ratio:.75}}),
       e('out-object','sub','result',{flowKind:'object',label:'Receipt',sourceEndpoint:ep('sub',exit,'top'),sourcePort:{side:'right',ratio:.25}}));
      if(multiple===2) parent.edges.push(e('retry-flow','retry','sub',{targetEndpoint:ep('sub',entry,'top'),targetPort:{side:'left',ratio:.2}}),e('audit-flow','sub','log',{sourceEndpoint:ep('sub',exit,'bottom'),sourcePort:{side:'right',ratio:.8}}));
    }
    return {...parent,name,title,meta:{hierarchy:{rootId:'root',activities:{sub:g,...other}}}};
  }
  const simple=()=>graph([n('validate','Validate',120,90),n('charge','Charge',120,230)],[e('do','validate','charge')],400,320);
  const decision=graph([n('check','Valid?',220,70,'decision'),n('yes','Accept',80,180),n('no','Reject',340,180),n('merge','',220,300,'merge')],[e('yes-flow','check','yes',{label:'[yes]'}),e('no-flow','check','no',{label:'[no]'}),e('y-merge','yes','merge'),e('n-merge','no','merge')],520,420);
  const parallel=graph([n('fork','',210,70,'fork'),n('a','Pack',70,180),n('b','Invoice',350,180),n('join','',210,300,'join')],[e('fa','fork','a'),e('fb','fork','b'),e('aj','a','join'),e('bj','b','join')],540,410);
  const nested=graph([n('validate','Validate',40,230),child('payment','Payment',300,230,{type:'CallBehaviorAction',expandedGeometry:{width:340,height:300}}),n('confirm','Confirm',550,230)],[e('v-p','validate','payment',{targetEndpoint:ep('payment','authorize','left')}),e('p-c','payment','confirm',{sourceEndpoint:ep('payment','transfer','right')})],740,500);
  const payment=graph([n('authorize','Authorize',65,80),n('transfer','Transfer',65,190)],[e('transfer-flow','authorize','transfer')],300,290);
  return [
    fixture('gh-sequential','GH 1 · Sequential subactivity',simple(),'validate','charge'),
    fixture('gh-nested','GH 2 · Three-level hierarchy',nested,'validate','confirm',{payment}),
    fixture('gh-decision','GH 3 · Decision / Merge',decision,'check','merge'),
    fixture('gh-parallel','GH 4 · Fork / Join',parallel,'fork','join'),
    fixture('gh-object-flow','GH 5 · Control + Object flows',simple(),'validate','charge',{},true),
    fixture('gh-multiple-boundary','GH 6 · Multiple boundary flows',simple(),'validate','charge',{},2)
  ];
}));
