import connectDB from '@/lib/mongodb';
import User from '@/models/User';
import Hospital from '@/models/Hospital';
import { isValidObjectId } from '@/lib/validation';
import { handleApiError, ValidationError, NotFoundError } from '@/lib/errors';
import { getRequestId } from '@/lib/logger';

export async function GET(request, { params }) {
  const requestId = getRequestId(request);
  try {
    const { hospitalId } = await params;

    if (!hospitalId || hospitalId === 'undefined' || !isValidObjectId(hospitalId)) {
      throw new ValidationError('Valid hospital ID is required');
    }

    await connectDB();

    const hospital = await Hospital.findById(hospitalId);
    if (!hospital) {
      throw new NotFoundError('Hospital not found');
    }

    const doctors = await User.find({
      role: 'doctor',
      'profile.hospitalId': hospitalId,
      isActive: true,
    }).select('_id email profile.firstName profile.lastName profile.specialization profile.hospital profile.licenseNumber');

    const formattedDoctors = doctors.map(doc => ({
      _id: doc._id,
      email: doc.email,
      firstName: doc.profile.firstName,
      lastName: doc.profile.lastName,
      specialization: doc.profile.specialization,
      hospital: doc.profile.hospital,
      licenseNumber: doc.profile.licenseNumber,
    }));

    return Response.json({
      hospital: {
        _id: hospital._id,
        name: hospital.name,
        address: hospital.address,
        phone: hospital.phone,
        email: hospital.email,
      },
      doctors: formattedDoctors,
    });
  } catch (error) {
    return handleApiError(error, { request, requestId, route: 'GET /api/hospitals/[hospitalId]/doctors' });
  }
}
