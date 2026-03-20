const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

// Store all active rooms
// rooms = { 'ABCD': { players: [{id, name}] } }
const rooms = {};

// Generate a random 4-letter room code
function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code = '';
    for (let i = 0; i < 4; i++) {
        code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
}

// Build a full 52 card deck
function createDeck() {
    const suits = ['Hearts', 'Diamonds', 'Clubs', 'Spades'];
    const values = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
    const deck = [];

    for (const suit of suits) {
        for (const value of values) {
            deck.push({ suit, value });
        }
    }
    return deck;
}

// Shuffle a deck using the Fisher-Yates algorithm
function shuffleDeck(deck) {
    for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
}

// Get the next player index who still has cards
function getNextTurn(room) {
    const numPlayers = room.players.length;
    let next = (room.currentTurn + 1) % numPlayers;

    // Loop until we find a player with cards (safety: max full loop)
    let attempts = 0;
    while (room.players[next].pile.length === 0 && attempts < numPlayers) {
        next = (next + 1) % numPlayers;
        attempts++;
    }
    return next;
}

io.on('connection', (socket) => {
    console.log('Player connected:', socket.id);

    // Player wants to join or create a room
    socket.on('join-room', (data) => {
        const playerName = data.name;
        let roomCode = data.code.toUpperCase();

        // If no code given, create a new room
        if (!roomCode) {
            roomCode = generateRoomCode();
            rooms[roomCode] = { players: [] };
        }

        // If code given but room doesn't exist, tell the client
        if (!rooms[roomCode]) {
            socket.emit('error-msg', 'Room not found. Check the code and try again.');
            return;
        }

        // Add player to room
        rooms[roomCode].players.push({ id: socket.id, name: playerName });

        // Make this socket officially join the Socket.io room
        socket.join(roomCode);

        // Remember which room this socket is in
        socket.roomCode = roomCode;
        socket.playerName = playerName;

        // Tell the joining player they succeeded
        socket.emit('room-joined', {
            roomCode,
            players: rooms[roomCode].players
        });

        // Tell everyone else in the room the list updated
        socket.to(roomCode).emit('room-updated', {
            players: rooms[roomCode].players
        });

        console.log(`${playerName} joined room ${roomCode}`);
    });

    // A player wants to start the game
    socket.on('start-game', () => {
    const roomCode = socket.roomCode;
    if (!roomCode || !rooms[roomCode]) return;

    const room = rooms[roomCode];

    // Create and shuffle the deck
    const deck = shuffleDeck(createDeck());

    // Deal cards evenly to each player
    // Each player gets a face-down pile (an array of cards)
    const numPlayers = room.players.length;
    room.players.forEach((player, index) => {
        player.pile = [];
    });

    // Deal one card at a time to each player in turn
    deck.forEach((card, index) => {
        const playerIndex = index % numPlayers;
        room.players[playerIndex].pile.push(card);
    });

    // Central pile where flipped cards land (starts empty)
    room.centralPile = [];

    // Track whose turn it is
    room.currentTurn = 0; // index into room.players array

    // Tell everyone the game has started and how many cards they have
    room.players.forEach(player => {
        io.to(player.id).emit('game-started', {
            yourName: player.name,
            cardCount: player.pile.length,
            players: room.players.map(p => ({
                name: p.name,
                cardCount: p.pile.length
            })),
            currentTurn: room.players[room.currentTurn].name
        });
    });

    console.log(`Game started in room ${roomCode}. Cards dealt.`);
    room.players.forEach(p => {
        console.log(`  ${p.name}: ${p.pile.length} cards`);
    });
});
socket.on('flip-card', () => {
    const roomCode = socket.roomCode;
    if (!roomCode || !rooms[roomCode]) return;

    const room = rooms[roomCode];
    const playerIndex = room.players.findIndex(p => p.id === socket.id);

    // Make sure it's actually this player's turn
    if (playerIndex !== room.currentTurn) {
        socket.emit('error-msg', 'Not your turn!');
        return;
    }

    const player = room.players[playerIndex];

    // If this player has no cards, skip their turn
    if (player.pile.length === 0) {
        room.currentTurn = getNextTurn(room);
        const nextPlayerName = room.players[room.currentTurn].name;
        io.to(roomCode).emit('turn-skipped', {
            skipped: player.name,
            nextTurn: nextPlayerName
        });
        return;
    }

    // Take the top card from their pile
    const card = player.pile.shift();

    // Add to central pile
    room.centralPile.push({ card, playedBy: player.name });

    // Move to next player's turn (skipping empty-piled players)
    room.currentTurn = getNextTurn(room);
    const nextPlayerName = room.players[room.currentTurn].name;

    // The two most recent cards on the central pile (for display)
    const pileLength = room.centralPile.length;
    const topTwo = {
        right: room.centralPile[pileLength - 1]?.card || null,
        left:  room.centralPile[pileLength - 2]?.card || null
    };

    // Check if the top two cards match (potential snap!)
    const snapAvailable = pileLength >= 2 &&
        topTwo.left.value === topTwo.right.value;

    // Tell all players what happened
    io.to(roomCode).emit('card-flipped', {
        flippedBy: player.name,
        cardCount: player.pile.length,
        topTwo,
        nextTurn: nextPlayerName,
        snapAvailable,
        allPlayers: room.players.map(p => ({
            name: p.name,
            cardCount: p.pile.length
        }))
    });

    console.log(`${player.name} flipped ${card.value} of ${card.suit}. Next: ${nextPlayerName}. Snap: ${snapAvailable}`);
});

socket.on('call-snap', () => {
    const roomCode = socket.roomCode;
    if (!roomCode || !rooms[roomCode]) return;

    const room = rooms[roomCode];
    const player = room.players.find(p => p.id === socket.id);

    // Must have at least 2 cards on the central pile
    if (room.centralPile.length < 2) {
        socket.emit('snap-invalid', 'No cards to snap yet!');
        return;
    }

    // Check the top two cards actually match
    const pileLength = room.centralPile.length;
    const topCard    = room.centralPile[pileLength - 1].card;
    const secondCard = room.centralPile[pileLength - 2].card;

    if (topCard.value !== secondCard.value) {
        // Wrong snap — player loses 3 cards as a penalty
        const penalty = Math.min(3, player.pile.length);
        const penaltyCards = player.pile.splice(0, penalty);
        // Penalty cards go to the bottom of the central pile
        room.centralPile.unshift(...penaltyCards.map(c => ({
            card: c, playedBy: player.name
        })));

        io.to(roomCode).emit('snap-wrong', {
            calledBy: player.name,
            penalty,
            allPlayers: room.players.map(p => ({
                name: p.name,
                cardCount: p.pile.length
            }))
        });

        console.log(`${player.name} called snap wrongly! Lost ${penalty} cards.`);
        return;
    }

    // Valid snap — winner gets the whole central pile
    const wonCards = room.centralPile.map(entry => entry.card);
    player.pile.push(...wonCards);
    room.centralPile = [];

    // Check if game is over — only one player has cards left
    const remaining = room.players.filter(p => p.pile.length > 0);

    if (remaining.length === 1) {
        // Game over!
        io.to(roomCode).emit('game-over', {
            winner: remaining[0].name,
            allPlayers: room.players.map(p => ({
                name: p.name,
                cardCount: p.pile.length
            }))
        });
        console.log(`Game over! ${remaining[0].name} wins!`);
        return;
    }

    // Game continues — winner goes first after a snap
    room.currentTurn = room.players.findIndex(p => p.id === socket.id);

    io.to(roomCode).emit('snap-success', {
        winner: player.name,
        cardsWon: wonCards.length,
        allPlayers: room.players.map(p => ({
            name: p.name,
            cardCount: p.pile.length
        })),
        nextTurn: player.name
    });

    console.log(`${player.name} snapped! Won ${wonCards.length} cards.`);
});

    // Player disconnects
    socket.on('disconnect', () => {
        const roomCode = socket.roomCode;
        if (!roomCode || !rooms[roomCode]) return;

        // Remove them from the room
        rooms[roomCode].players = rooms[roomCode].players.filter(
            p => p.id !== socket.id
        );

        console.log(`${socket.playerName} left room ${roomCode}`);

        // If room is empty, delete it
        if (rooms[roomCode].players.length === 0) {
            delete rooms[roomCode];
            console.log(`Room ${roomCode} deleted`);
        } else {
            // Tell remaining players the list updated
            io.to(roomCode).emit('room-updated', {
                players: rooms[roomCode].players
            });
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
