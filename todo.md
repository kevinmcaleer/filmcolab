# FilmColab Project Todo List

**GitHub Project:** https://github.com/users/kevinmcaleer/projects/20

## Epic Issues
- [Phase 1: Foundation & Setup](https://github.com/kevinmcaleer/filmcolab/issues/1) - Epic
- [Phase 2: Backend API Development](https://github.com/kevinmcaleer/filmcolab/issues/2) - Epic
- [Phase 3: Frontend Development](https://github.com/kevinmcaleer/filmcolab/issues/3) - Epic
- [Phase 4: Advanced Features](https://github.com/kevinmcaleer/filmcolab/issues/4) - Epic
- [Phase 5: Testing & Deployment](https://github.com/kevinmcaleer/filmcolab/issues/5) - Epic

---

## Phase 1: Foundation & Setup ✅ COMPLETED
- [x] 1. Setup project structure and configuration
- [x] 2. Design and document database schema (design/database.dbml)
- [x] 3. Setup database (PostgreSQL 192.168.2.1:5433) and Alembic migrations
- [x] 4. Implement core data models (User, Account, Storyboard, Card, Character, Actor, Location, Props, Scene, Shot)

**Status**: All tasks completed! See [design/phase1_summary.md](design/phase1_summary.md) for details.

## Phase 2: Backend API Development
- [ ] 5. Build REST API foundation (Flask/FastAPI, auth, logging)
- [ ] 6. Implement Storyboard CRUD API endpoints
- [ ] 7. Implement Card CRUD API endpoints (create, update, delete, reorder, insert, group)
- [ ] 8. Implement md2script parser integration for markdown script import
- [ ] 9. Implement placeholder image generator (grey outlines, Final Cut Pro style)
- [ ] 10. Build character/actor management API with @mention support
- [ ] 11. Implement metadata tracking (cast, props, locations per card)

## Phase 3: Frontend Development
- [ ] 12. Build frontend foundation (Bootstrap, Jinja2, separate HTML/CSS/JS files)
- [ ] 13. Implement storyboard view UI with drag-and-drop
- [ ] 14. Implement card reading/writing modes (markdown editing vs rendered HTML)
- [ ] 15. Implement real-time collaboration (WebSocket/polling, conflict resolution)

## Phase 4: Advanced Features
- [ ] 16. Implement Final Cut Pro XML export with placeholder scenes
- [ ] 17. Build automatic lists generation (shot lists, call sheets, props lists)

## Phase 5: Testing & Deployment
- [ ] 18. Setup comprehensive testing (pytest, 80%+ coverage)
- [ ] 19. Create deployment documentation (design/deployment_tasks)
- [ ] 20. Polish and final integration

## Notes
- All SQL stored in .sql files
- Database changes documented in design/database.dbml
- Database changes managed via Alembic migrations
- Migration docs in design/migrations/
- Feature documentation in design/epic.md
- Bootstrap for UI layout
- Separate HTML/CSS/JS files (no inline code)
- Jinja2 for templating
- Environment variables for configuration
- Logging module (no print statements)
- Backend API is source of truth for state
