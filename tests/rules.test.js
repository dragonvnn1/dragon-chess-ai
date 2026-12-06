import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from 'chess.js';
test('refuses illegal moves and detects checkmate',()=>{
 const chess=new Chess();
 assert.throws(()=>chess.move('e5'));
 for(const san of ['f3','e5','g4','Qh4#'])chess.move(san);
 assert.equal(chess.isCheckmate(),true);
});
test('handles en passant, castling, underpromotion and threefold repetition',()=>{
 const chess=new Chess();
 for(const san of ['e4','a6','e5','d5'])chess.move(san);
 assert.equal(chess.move('exd6').isEnPassant(),true);
 assert.equal(chess.get('d5'),undefined);
 const castle=new Chess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
 assert.equal(castle.move('O-O').isKingsideCastle(),true);
 const promotion=new Chess('7k/P7/8/8/8/8/8/7K w - - 0 1');
 assert.equal(promotion.move('a8=N').promotion,'n');
 const repeat=new Chess();
 for(let i=0;i<2;i++)for(const san of ['Nf3','Nf6','Ng1','Ng8'])repeat.move(san);
 assert.equal(repeat.isThreefoldRepetition(),true);
});
