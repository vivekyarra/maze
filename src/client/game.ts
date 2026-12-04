import { createEngine } from './engine';
import { startGame } from './ui/app';

const root = document.getElementById('app');
if (root) void startGame(root, createEngine);
