const socket = io();
let myName = '';

// --- Element references ---
const joinBtn = document.getElementById('join-btn');
const startBtn = document.getElementById('start-btn');
const playerNameInput = document.getElementById('player-name');
const roomCodeInput = document.getElementById('room-code');
const joinForm = document.getElementById('join-form');
const waitingRoom = document.getElementById('waiting-room');
const displayRoomCode = document.getElementById('display-room-code');
const playerList = document.getElementById('player-list');
const waitingMsg = document.getElementById('waiting-msg');
const lobbyScreen = document.getElementById('lobby-screen');
const gameScreen = document.getElementById('game-screen');

// --- Join or create a room ---
joinBtn.addEventListener('click', () => {
    const name = playerNameInput.value.trim();
    const code = roomCodeInput.value.trim();

    if (!name) {
        alert('Please enter your name!');
        return;
    }

    // Send event to server with player name and room code
    socket.emit('join-room', { name, code });
});

// --- Server tells us we joined successfully ---
socket.on('room-joined', (data) => {
    // data contains: roomCode, players array
    displayRoomCode.textContent = data.roomCode;
    joinForm.style.display = 'none';
    waitingRoom.style.display = 'block';
    updatePlayerList(data.players);
});

// --- Server tells us the room was updated (someone joined/left) ---
socket.on('room-updated', (data) => {
    updatePlayerList(data.players);

    if (data.players.length >= 2) {
        waitingMsg.textContent = 'Ready to start!';
        startBtn.style.display = 'inline-block';
    } else {
        waitingMsg.textContent = 'Waiting for at least 2 players...';
        startBtn.style.display = 'none';
    }
});

// --- Start button clicked ---
startBtn.addEventListener('click', () => {
    socket.emit('start-game');
});

// --- Flip card button clicked ---
document.getElementById('flip-btn').addEventListener('click', () => {
    socket.emit('flip-card');
});

// --- Snap button clicked ---
document.getElementById('snap-btn').addEventListener('click', () => {
    socket.emit('call-snap');
});

// --- Server says game is starting ---
socket.on('game-started', (data) => {
    lobbyScreen.style.display = 'none';
    gameScreen.style.display = 'block';

    // Store our own name for reference
    myName = data.yourName;

    // Show your info
    document.getElementById('your-name-display').textContent = data.yourName;
    document.getElementById('your-card-count').textContent = data.cardCount;

    // Show opponents
    const opponentsArea = document.getElementById('opponents-area');
    opponentsArea.innerHTML = '';
    data.players.forEach(p => {
        if (p.name !== data.yourName) {
            const box = document.createElement('div');
            box.className = 'opponent-box';
            box.id = 'opp-' + p.name;
            box.innerHTML = `
                <div class="opp-name">${p.name}</div>
                <div class="opp-count">${p.cardCount} cards</div>
            `;
            opponentsArea.appendChild(box);
        }
    });

    // Show whose turn it is
    setStatus(data.currentTurn === data.yourName ? 'Your turn — flip a card!' : `${data.currentTurn}'s turn...`);

    // Enable flip button only if it's your turn
    document.getElementById('flip-btn').disabled = (data.currentTurn !== data.yourName);
});

// --- Server tells us a card was flipped ---
socket.on('card-flipped', (data) => {
    // Update card counts for everyone
    data.allPlayers.forEach(p => {
        if (p.name === myName) {
            document.getElementById('your-card-count').textContent = p.cardCount;
        } else {
            const oppBox = document.getElementById('opp-' + p.name);
            if (oppBox) {
                oppBox.querySelector('.opp-count').textContent = p.cardCount + ' cards';
            }
        }
    });

    // Update the central pile display
    updateCentralPile(data.topTwo);

    // Update turn
    const isMyTurn = data.nextTurn === myName;
    document.getElementById('flip-btn').disabled = !isMyTurn;

    if (data.snapAvailable) {
        setStatus('👀 SNAP available! Quick!');
    } else if (isMyTurn) {
        setStatus('Your turn — flip a card!');
    } else {
        setStatus(`${data.nextTurn}'s turn...`);
    }
});


// --- Valid snap called ---
socket.on('snap-success', (data) => {
    // Clear the central pile display
    updateCentralPile({ left: null, right: null });

    // Update card counts
    data.allPlayers.forEach(p => {
        if (p.name === myName) {
            document.getElementById('your-card-count').textContent = p.cardCount;
        } else {
            const oppBox = document.getElementById('opp-' + p.name);
            if (oppBox) {
                oppBox.querySelector('.opp-count').textContent = p.cardCount + ' cards';
            }
        }
    });

    // Update turn
    const isMyTurn = data.nextTurn === myName;
    document.getElementById('flip-btn').disabled = !isMyTurn;

    if (data.winner === myName) {
        setStatus(`✅ You called Snap! Won ${data.cardsWon} cards!`);
    } else {
        setStatus(`${data.winner} called Snap and won ${data.cardsWon} cards!`);
    }
});

// --- Wrong snap called ---
socket.on('snap-wrong', (data) => {
    // Update card counts
    data.allPlayers.forEach(p => {
        if (p.name === myName) {
            document.getElementById('your-card-count').textContent = p.cardCount;
        } else {
            const oppBox = document.getElementById('opp-' + p.name);
            if (oppBox) {
                oppBox.querySelector('.opp-count').textContent = p.cardCount + ' cards';
            }
        }
    });

    if (data.calledBy === myName) {
        setStatus(`❌ Wrong snap! You lost ${data.penalty} cards as penalty.`);
    } else {
        setStatus(`${data.calledBy} called Snap wrongly and lost ${data.penalty} cards!`);
    }
});

// --- A player's turn was skipped (no cards to flip) ---
socket.on('turn-skipped', (data) => {
    const isMyTurn = data.nextTurn === myName;
    document.getElementById('flip-btn').disabled = !isMyTurn;

    if (data.skipped === myName) {
        setStatus(`You have no cards to flip — turn skipped. ${data.nextTurn}'s turn.`);
    } else {
        setStatus(`${data.skipped} has no cards — turn skipped. ${data.nextTurn}'s turn.`);
    }
});

// --- Game over ---
socket.on('game-over', (data) => {
    document.getElementById('flip-btn').disabled = true;
    document.getElementById('snap-btn').disabled = true;

    if (data.winner === myName) {
        setStatus(`🎉 You win! Congratulations!`);
    } else {
        setStatus(`${data.winner} wins! Better luck next time.`);
    }
});

// --- Server sends an error message ---
socket.on('error-msg', (msg) => {
    alert(msg);
});

// --- Helper: rebuild the player list on screen ---
function updatePlayerList(players) {
    playerList.innerHTML = '';
    players.forEach(p => {
        const li = document.createElement('li');
        li.textContent = p.name;
        playerList.appendChild(li);
    });
}

// --- Helper: update the status message ---
function setStatus(msg) {
    document.getElementById('status-msg').textContent = msg;
}

// --- Helper: update the two card slots in the central pile ---
function updateCentralPile(topTwo) {
    updateCardSlot('slot-left', topTwo.left);
    updateCardSlot('slot-right', topTwo.right);
}

function updateCardSlot(slotId, card) {
    const slot = document.getElementById(slotId);
    slot.innerHTML = '';

    if (!card) {
        // Empty slot
        const empty = document.createElement('div');
        empty.className = 'card face-down';
        empty.textContent = '?';
        slot.appendChild(empty);
        return;
    }

    const div = document.createElement('div');
    const suitClass = card.suit.toLowerCase();
    div.className = `card face-up ${suitClass}`;

    const suitSymbols = {
        Hearts: '♥', Diamonds: '♦', Clubs: '♣', Spades: '♠'
    };

    div.innerHTML = `
        <span>${card.value}</span>
        <span>${suitSymbols[card.suit]}</span>
    `;
    slot.appendChild(div);
}