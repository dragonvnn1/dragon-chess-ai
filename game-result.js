const colorNames = {w:'Trắng',b:'Đen'};

export function describeResult(result, reason, perspective) {
  const winner = result === '1-0' ? 'w' : result === '0-1' ? 'b' : null;
  const loser = winner === 'w' ? 'b' : 'w';
  const label = color => perspective ? color === perspective ? 'Bạn' : 'Đối thủ' : 'Quân '+colorNames[color];
  if (reason === 'voided') {
    return {kind:'neutral',title:'Trận đã bị hủy',detail:'Trận kết thúc theo quyết định quản trị.',score:''};
  }
  if (result === '1/2-1/2') {
    const drawReasons = {
      agreement:'Hai bên đồng ý hòa.', stalemate:'Bên đến lượt không còn nước đi hợp lệ và vua không bị chiếu.',
      repetition:'Thế cờ lặp lại ba lần.', material:'Hai bên không đủ quân để chiếu hết.',
      fifty:'50 nước liên tiếp không đi tốt và không ăn quân.', draw:'Ván cờ kết thúc với tỷ số hòa.'
    };
    return {kind:'draw',title:'Hòa cờ',detail:drawReasons[reason]??drawReasons.draw,score:'½ – ½'};
  }
  if (!winner) return {kind:'neutral',title:'Ván đã kết thúc',detail:'',score:''};
  const detail = {
    checkmate:label(winner)+' chiếu hết.',
    timeout:label(loser)+' hết giờ.',
    resigned:label(loser)+' đầu hàng.'
  };
  return {
    kind:perspective ? winner===perspective?'win':'loss':'neutral',
    title:perspective ? winner===perspective?'Bạn thắng!':'Bạn thua':'Quân '+colorNames[winner]+' thắng',
    detail:detail[reason]??'Quân '+colorNames[winner]+' thắng.',
    score:result==='1-0'?'1 – 0':'0 – 1'
  };
}
