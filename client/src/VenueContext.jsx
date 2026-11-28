import { createContext, useContext } from 'react';

// Venue settings loaded from the server (name, courts, rates, today's date in Cebu).
export const VenueContext = createContext(null);
export const useVenue = () => useContext(VenueContext);
