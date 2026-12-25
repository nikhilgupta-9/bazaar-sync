-- Tuesday Decay Roll Strategy (Weekly 0.3-Delta Strangle)
-- Runs on Bazaar Sync's existing MySQL database (mysql2 pool).

CREATE TABLE IF NOT EXISTS strategy_cycles (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  symbol        VARCHAR(32) NOT NULL,
  started_at    DATETIME NOT NULL,
  ends_at       DATETIME NOT NULL,          -- next Monday 11:00 AM IST
  status        ENUM('ACTIVE','COMPLETED') NOT NULL DEFAULT 'ACTIVE',
  created_at    DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_strategy_cycles_sym_status (symbol, status),
  INDEX idx_strategy_cycles_ends_at (status, ends_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS option_legs (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  cycle_id        INT NOT NULL,
  option_type     ENUM('CE','PE') NOT NULL,
  strike          DECIMAL(10,2) NOT NULL,
  expiry          DATE NOT NULL,
  lots            INT NOT NULL,
  entry_premium   DECIMAL(10,2) NOT NULL,
  target_premium  DECIMAL(10,2) NOT NULL,   -- = entry_premium * 0.5 (0 for BUYBACK_CLOSE)
  current_premium DECIMAL(10,2) NULL,
  status          ENUM('OPEN','BOOKED','CLOSED') NOT NULL DEFAULT 'OPEN',
  role            ENUM('ORIGINAL_SELL','REBALANCE_SELL','BUYBACK_CLOSE') NOT NULL,
  parent_leg_id   INT NULL,
  booked_at       DATETIME NULL,
  created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (cycle_id) REFERENCES strategy_cycles(id),
  FOREIGN KEY (parent_leg_id) REFERENCES option_legs(id),
  INDEX idx_option_legs_cycle (cycle_id, status),
  INDEX idx_option_legs_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
