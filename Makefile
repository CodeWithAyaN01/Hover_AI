# HoverAI Makefile
# Works with GNU make under Git Bash / MSYS2 / WSL, or cmd/PowerShell with make installed
# (e.g. `winget install ezwinports.make` or `choco install make`).
# Commands avoid POSIX-only tools (rm, cp) so they run in either shell.

.DEFAULT_GOAL := help
.PHONY: help setup install env start dev build clean clean-dist reinstall rebuild-native electron-check audit

NODE_RM = node -e "for (const p of process.argv.slice(1)) require('fs').rmSync(p,{recursive:true,force:true})"

help: ## Show this help
	@echo HoverAI - available targets:
	@echo   make setup           Install deps, ensure .env exists, verify Electron
	@echo   make install         npm install
	@echo   make env             Create .env from template if missing
	@echo   make start           Launch the app (npm start)
	@echo   make build           Build the Windows installer into dist/
	@echo   make clean           Remove dist/
	@echo   make reinstall       Delete node_modules and reinstall
	@echo   make rebuild-native  Rebuild native modules (keytar) for Electron
	@echo   make electron-check  Verify the Electron binary is present
	@echo   make audit           npm audit

setup: install env electron-check ## Full first-time setup

install: ## Install npm dependencies
	npm install

env: ## Create .env if missing
	@node -e "const fs=require('fs'); if(fs.existsSync('.env')){console.log('.env already exists')}else{fs.writeFileSync('.env','GEMINI_API_KEY=YOUR_API_KEY\n');console.log('Created .env - add your GEMINI_API_KEY')}"

start: ## Run the app
	npm start

dev: start

build: ## Build the Windows installer
	npm run build

clean: clean-dist

clean-dist:
	$(NODE_RM) dist

reinstall: ## Wipe node_modules and reinstall
	$(NODE_RM) node_modules
	npm install

rebuild-native: ## Rebuild native modules against Electron
	npx electron-rebuild

electron-check: ## Ensure the Electron binary was downloaded
	@node -e "const fs=require('fs');if(!fs.existsSync('node_modules/electron/dist')){console.error('Electron binary missing. Run: node node_modules/electron/install.js');process.exit(1)}console.log('Electron binary OK')"

audit:
	npm audit
