# Skipped Tests - Features Not Implemented

**Status**: 188 tests passing, 1 test skipped

## Summary
One test is currently skipped because the underlying feature is not yet implemented.

## Skipped Tests

### 1. Pagination for Card Listing
- **Test**: `test_list_cards_pagination`
- **Location**: `tests/test_cards_api.py:290`
- **Reason**: Pagination not implemented
- **Issue**: The `GET /storyboards/{id}/cards` endpoint doesn't support pagination parameters (`page`, `page_size`)
- **Expected Behavior**: Should accept `page` and `page_size` query parameters and return paginated results with metadata
- **Implementation Needed**:
  - Add `page` and `page_size` query parameters to endpoint
  - Update `CardListResponse` schema to include pagination metadata
  - Modify query to use `limit()` and `offset()`

## Implementation Notes

### Pagination
- Current implementation returns all cards for a storyboard
- No performance issue for Phase 1 (typical storyboards have <100 cards)
- Should implement when scaling to larger projects
- Standard pagination pattern: `skip = (page - 1) * page_size`

## Testing Impact
- **Test Coverage**: 65% line coverage of `app/` (below the 80% target)
- **Impact**: Low - the skipped feature is an enhancement, not a critical bug

## Acceptance Criteria for Implementation
- [ ] Implement pagination for card listing endpoint
- [ ] Remove `@pytest.mark.skip` decorator from the pagination test
- [ ] Update API documentation with pagination details
