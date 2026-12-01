import { submitContact } from './api';

export const googleReviewUrl = value => {
  const placeId = String(value || '').trim();
  if (!/^[A-Za-z0-9_-]{10,256}$/.test(placeId)) throw new Error('Enter the Google Place ID for your business, not a search result or an example ID.');
  return `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`;
};

// Physical card inquiries use the existing contact endpoint. A saved inquiry
// is not a paid order or a confirmation that a card has been dispatched.
export const requestNfcCard = async ({ user, kind, details }) => {
  const name = String(user?.name || '').trim();
  const phone = String(user?.mobile || user?.phone || '').trim();
  if (!name || phone.replace(/\D/g, '').length < 10) throw new Error('Add your name and mobile number in My Profile before requesting a card.');
  const response = await submitContact({ name, phone, email: user?.email || '', source: 'app-nfc-card-request', message: `${kind}\n${details}` });
  if (response?.data?.success !== true || !response.data.data?._id) throw new Error('Your card request could not be confirmed. Please try again.');
  return { id: response.data.data._id };
};
