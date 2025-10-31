// Pictop Full Multiplayer Server (Express + Socket.IO)
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());
app.get('/', (req,res)=> res.send('Pictop server running'));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET","POST"] }
});

const rooms = {}; // code -> room state

function makeCode(){
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code=""; for(let i=0;i<4;i++) code+=chars[Math.floor(Math.random()*chars.length)];
  return rooms[code] ? makeCode() : code;
}

function roomState(code){
  const r = rooms[code];
  if(!r) return null;
  return {
    code,
    host: r.hostId,
    players: Array.from(r.players.values()).map(p=>({id:p.id, name:p.name, ready:p.ready})),
    round: r.round,
    roundsTotal: r.roundsTotal
  };
}

io.on('connection', (socket)=>{
  socket.emit('connected', {id: socket.id});

  socket.on('createRoom', ({name})=>{
    const code = makeCode();
    rooms[code] = {
      code, hostId: socket.id,
      players: new Map(),
      round: 0, roundsTotal: 0,
      status: 'lobby',
      order: [],
      chains: {}, // ownerId -> { ownerId, steps: [], ownerName }
      assignment: new Map(), // socketId -> current ownerId (which chain they edit)
      constraints: true,
      roundTime: 60
    };
    const r = rooms[code];
    r.players.set(socket.id, {id: socket.id, name: name||'Host', ready:false});
    socket.join(code);
    socket.data.room = code;
    socket.emit('roomCreated', {code, host: r.hostId});
    io.to(code).emit('lobbyState', roomState(code));
  });

  socket.on('joinRoom', ({code, name})=>{
    code = (code||'').toUpperCase();
    const r = rooms[code];
    if(!r) return socket.emit('errorMsg', {message:'Room not found'});
    if(r.status!=='lobby') return socket.emit('errorMsg', {message:'Game already started'});
    r.players.set(socket.id, {id: socket.id, name: name||'Player', ready:false});
    socket.join(code);
    socket.data.room = code;
    socket.emit('roomJoined', {code, host: r.hostId});
    io.to(code).emit('lobbyState', roomState(code));
  });

  socket.on('setReady', ({ready, name})=>{
    const code = socket.data.room; if(!rooms[code]) return;
    const r = rooms[code];
    const p = r.players.get(socket.id); if(!p) return;
    p.ready = !!ready; if(name) p.name = name;
    io.to(code).emit('lobbyState', roomState(code));
  });

  socket.on('startGame', ({roundTime, constraints})=>{
    const code = socket.data.room; if(!rooms[code]) return;
    const r = rooms[code];
    if(socket.id !== r.hostId) return;
    r.status='playing';
    r.roundTime = Math.max(30, Math.min(120, roundTime||60));
    r.constraints = !!constraints;

    r.order = Array.from(r.players.keys());
    r.roundsTotal = r.order.length;
    r.round = 1;

    // init chains (blank images, owner names)
    r.chains = {};
    r.order.forEach(ownerId=>{
      r.chains[ownerId] = { ownerId, ownerName: r.players.get(ownerId)?.name || 'Player', steps: [] };
    });

    // assignment for round 1: each player edits the next player's chain (not their own)
    r.assignment = new Map();
    r.order.forEach((pid, i)=>{
      const ownerId = r.order[(i+1)%r.order.length];
      r.assignment.set(pid, ownerId);
    });

    // emit start to all with base blank
    const blank = makeBlank();
    r.order.forEach(pid=>{
      const ownerId = r.assignment.get(pid);
      io.to(pid).emit('gameStart', {
        round: r.round,
        roundsTotal: r.roundsTotal,
        roundTime: r.roundTime,
        assignmentOwnerId: ownerId,
        constraint: r.constraints ? randomConstraint() : null,
        baseImage: lastImageForChain(r, ownerId) || blank
      });
    });

    r.done = new Set();
  });

  socket.on('submitStep', ({imageData})=>{
    const code = socket.data.room; const r = rooms[code]; if(!r) return;
    const ownerId = r.assignment.get(socket.id); if(!ownerId) return;
    // store step
    r.chains[ownerId].steps.push(imageData);
    if(!r.done) r.done = new Set();
    r.done.add(socket.id);

    // when all players done -> next round or reveal
    if(r.done.size >= r.order.length){
      if(r.round < r.roundsTotal){
        // advance round
        r.round++;
        // compute new assignment: shift by round
        r.assignment = new Map();
        r.order.forEach((pid, i)=>{
          const ownerIdNext = r.order[(i + r.round)%r.order.length];
          r.assignment.set(pid, ownerIdNext);
        });
        // start next round for all
        r.order.forEach(pid=>{
          const ownerIdNext = r.assignment.get(pid);
          io.to(pid).emit('gameStart', {
            round: r.round,
            roundsTotal: r.roundsTotal,
            roundTime: r.roundTime,
            assignmentOwnerId: ownerIdNext,
            constraint: r.constraints ? randomConstraint() : null,
            baseImage: lastImageForChain(r, ownerIdNext) || makeBlank()
          });
        });
        r.done.clear();
      }else{
        // reveal
        r.status='reveal';
        // build chains for each owner
        const allChains = r.order.map(ownerId=>({ ownerId, ownerName: r.chains[ownerId].ownerName, steps: r.chains[ownerId].steps }));
        // send to each player: mark their own
        r.order.forEach(pid=>{
          const payload = allChains.map(c=>({ ownerName: c.ownerName, steps: c.steps, mine: c.ownerId===pid }));
          io.to(pid).emit('reveal', { chains: payload });
        });
      }
    }else{
      // tell this player to wait
      io.to(socket.id).emit('waitAll');
    }
  });

  socket.on('disconnect', ()=>{
    const code = socket.data.room; if(!rooms[code]) return;
    const r = rooms[code];
    r.players.delete(socket.id);
    r.order = r.order.filter(id=>id!==socket.id);
    if(r.players.size===0){ delete rooms[code]; return; }
    io.to(code).emit('lobbyState', roomState(code));
  });
});

function lastImageForChain(room, ownerId){
  const c = room.chains[ownerId];
  if(!c || c.steps.length===0) return null;
  return c.steps[c.steps.length-1];
}
function makeBlank(){
  // a small blank PNG (data URL) sized to client canvas 1280x800
  // We'll just send 1x1 transparent; client draws blank if missing.
  return null;
}
function randomConstraint(){
  const deck = ['2 colors only','Add something futuristic','Add a caption','Hide a cat','Grayscale only','Left half only','Big sticker only'];
  return deck[Math.floor(Math.random()*deck.length)];
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, ()=> console.log('Pictop server on :' + PORT));
