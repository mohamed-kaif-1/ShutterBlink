import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './ui/App';
import BoardView from './ui/BoardView';

const isBoardMode =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).has('board');

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isBoardMode ? <BoardView /> : <App />}</StrictMode>,
);
